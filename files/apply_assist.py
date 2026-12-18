#!/usr/bin/env python3
"""
apply_assist.py — Connects to user's open browser (port 9222), navigates to the job,
clicks "Easy Apply", fills all screening forms step-by-step using facts and Claude's Q&A,
and stops before final submission.
"""

import os
import sys
import json
import sqlite3
import argparse
from pathlib import Path
from playwright.sync_api import sync_playwright
import yaml

sys.path.append(str(Path(__file__).parent))
from checkpoint import guard_against_checkpoint, CheckpointPaused

ANSWER_BANK = Path(__file__).parent / "answer_bank.yaml"
DB_PATH = Path(__file__).parent / "jobs.db"

def load_answer_bank(path=ANSWER_BANK) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)

def match_skill_years(label_text: str, experience_years: dict) -> str | None:
    """Finds matching skill in experience_years mapping based on label text."""
    text_low = label_text.lower()
    for skill, years in experience_years.items():
        # Map skill keys to common label synonyms
        synonyms = [skill.replace("_", " ")]
        if skill == "total_software":
            synonyms += ["software development", "software engineering", "experience in software", "years of experience"]
        elif skill == "ai_llm":
            synonyms += ["ai", "llm", "artificial intelligence", "large language model", "generative ai", "genai"]
        elif skill == "react":
            synonyms += ["react.js", "reactjs"]
        elif skill == "nextjs":
            synonyms += ["next.js", "nextjs"]
        elif skill == "node":
            synonyms += ["node.js", "nodejs"]
            
        for syn in synonyms:
            if syn in text_low:
                return str(years)
    return None

def get_bank_answer(label_text: str, bank: dict) -> str | None:
    """Finds a matching value directly from the answer bank for the given label text."""
    label_text_low = label_text.lower()
    identity = bank.get("identity", {})
    prefs = bank.get("preferences", {})
    exp = bank.get("experience_years", {})
    
    # Direct facts matching
    if "notice" in label_text_low or "availability" in label_text_low:
        return str(prefs.get("notice_period", "Immediate"))
    elif "salary" in label_text_low or "ctc" in label_text_low or "compensation" in label_text_low:
        if "expected" in label_text_low:
            return str(prefs.get("expected_ctc_single", "10"))
        elif "current" in label_text_low:
            return str(prefs.get("current_ctc_lpa", "6"))
    elif "linkedin" in label_text_low:
        return identity.get("links", {}).get("linkedin", "")
    elif "github" in label_text_low:
        return identity.get("links", {}).get("github", "")
    elif "portfolio" in label_text_low or "website" in label_text_low:
        return identity.get("links", {}).get("portfolio", "")
    elif "phone" in label_text_low or "mobile" in label_text_low:
        return identity.get("phone", "")
    elif "email" in label_text_low:
        return identity.get("email", "")
    
    # Skill years check
    return match_skill_years(label_text, exp)

def get_bank_answer_for_dropdown(label_text: str, bank: dict) -> str | None:
    label_text_low = label_text.lower()
    prefs = bank.get("preferences", {})
    if "notice" in label_text_low:
        return str(prefs.get("notice_period", "Immediate"))
    elif "relocate" in label_text_low:
        return "yes" if prefs.get("open_to_relocation", True) else "no"
    elif "authorized" in label_text_low or "work in" in label_text_low:
        return "yes"
    return None

def get_bank_answer_for_radio(question_text: str, bank: dict) -> str | None:
    question_text_low = question_text.lower()
    prefs = bank.get("preferences", {})
    if "relocate" in question_text_low:
        return "yes" if prefs.get("open_to_relocation", True) else "no"
    elif "authorized" in question_text_low or "sponsorship" in question_text_low:
        return "yes" if "authorized" in question_text_low else "no"
    return None

def fill_form_page(page, bank: dict, screening_qa: list) -> list[str]:
    """Fills fields on the current visible step of the Easy Apply form. Returns logs of what was filled."""
    # Find all form fields
    labels = page.query_selector_all("label")
    filled_logs = []
    
    identity = bank.get("identity", {})
    prefs = bank.get("preferences", {})
    exp = bank.get("experience_years", {})
    
    # Try filling by matching label texts
    for label in labels:
        try:
            label_text = label.inner_text().strip()
            input_id = label.get_attribute("for")
            if not input_id:
                continue
                
            input_element = page.query_selector(f"#{input_id}")
            if not input_element or not input_element.is_visible():
                continue
                
            label_text_low = label_text.lower()
            
            # Check answer bank first
            answer = get_bank_answer(label_text, bank)
            is_claude_qa = False
            
            if not answer:
                # Fall back to screening QAs (Claude-generated)
                for qa in screening_qa:
                    if qa["question"].lower() in label_text_low or label_text_low in qa["question"].lower():
                        answer = qa["answer"]
                        is_claude_qa = True
                        break
            
            if answer:
                # Check pre-filled value
                val = input_element.input_value()
                if val and len(val.strip()) > 0:
                    # Field is pre-filled
                    if val.strip().lower() != answer.strip().lower():
                        if is_claude_qa:
                            filled_logs.append(f"Field '{label_text}' [FLAGGED MISMATCH] (pre-filled '{val}' differs from Claude suggestion '{answer}')")
                        else:
                            input_element.fill("")
                            input_element.fill(answer)
                            filled_logs.append(f"Field '{label_text}' (overwritten/corrected from bank) -> '{answer}'")
                    else:
                        filled_logs.append(f"Field '{label_text}' (pre-filled matches expected) -> '{val}'")
                else:
                    # Field is empty
                    input_element.fill("")
                    input_element.fill(answer)
                    filled_logs.append(f"Field '{label_text}' -> '{answer}'")
        except Exception as e:
            pass
            
    # 2. Select dropdowns
    selects = page.query_selector_all("select")
    for select in selects:
        try:
            label_text = ""
            select_id = select.get_attribute("id")
            if select_id:
                label_el = page.query_selector(f"label[for='{select_id}']")
                if label_el:
                    label_text = label_el.inner_text().strip()
            
            label_text_low = label_text.lower()
            
            # Check answer bank first
            answer = get_bank_answer_for_dropdown(label_text, bank)
            is_claude_qa = False
            
            if not answer:
                # Fall back to screening QAs
                for qa in screening_qa:
                    if qa["question"].lower() in label_text_low or label_text_low in qa["question"].lower():
                        answer = qa["answer"]
                        is_claude_qa = True
                        break
            
            if answer:
                # Check pre-selected value
                has_selection = select.evaluate("s => s.selectedIndex >= 0")
                selected_text = select.evaluate("s => s.options[s.selectedIndex].text").strip() if has_selection else ""
                has_value = select.evaluate("s => s.value") != ""
                
                if selected_text and has_value:
                    # Dropdown has a pre-selected option
                    if answer.lower() not in selected_text.lower() and selected_text.lower() not in answer.lower():
                        if is_claude_qa:
                            filled_logs.append(f"Dropdown '{label_text}' [FLAGGED MISMATCH] (pre-selected '{selected_text}' differs from Claude suggestion '{answer}')")
                        else:
                            options = select.query_selector_all("option")
                            best_val = None
                            for opt in options:
                                opt_text = opt.inner_text().strip().lower()
                                opt_val = opt.get_attribute("value")
                                if answer.lower() == opt_text or answer.lower() in opt_text or opt_text in answer.lower():
                                    best_val = opt_val
                                    break
                            if best_val:
                                select.select_option(value=best_val)
                                filled_logs.append(f"Dropdown '{label_text}' (overwritten/corrected from bank) selected option '{answer}'")
                    else:
                        filled_logs.append(f"Dropdown '{label_text}' (pre-selected matches expected) -> '{selected_text}'")
                else:
                    # Dropdown is empty/not selected
                    options = select.query_selector_all("option")
                    best_val = None
                    for opt in options:
                        opt_text = opt.inner_text().strip().lower()
                        opt_val = opt.get_attribute("value")
                        if answer.lower() == opt_text or answer.lower() in opt_text or opt_text in answer.lower():
                            best_val = opt_val
                            break
                    if best_val:
                        select.select_option(value=best_val)
                        filled_logs.append(f"Dropdown '{label_text}' selected option '{answer}'")
        except Exception as e:
            pass
            
    # 3. Radio Buttons (Yes/No fieldsets)
    fieldsets = page.query_selector_all("fieldset")
    for fieldset in fieldsets:
        try:
            legend = fieldset.query_selector("legend")
            if not legend:
                continue
            question_text = legend.inner_text().strip()
            question_text_low = question_text.lower()
            
            # Check answer bank first
            answer = get_bank_answer_for_radio(question_text, bank)
            is_claude_qa = False
            
            if not answer:
                # Fall back to screening QAs
                for qa in screening_qa:
                    if qa["question"].lower() in question_text_low or question_text_low in qa["question"].lower():
                        answer = qa["answer"]
                        is_claude_qa = True
                        break
            
            if answer:
                # Check pre-selected radio
                checked_radio = fieldset.query_selector("input[type='radio']:checked")
                if checked_radio:
                    radio_id = checked_radio.get_attribute("id")
                    radio_label = fieldset.query_selector(f"label[for='{radio_id}']")
                    label_val = radio_label.inner_text().strip() if radio_label else ""
                    
                    if (answer.lower() != label_val.lower() and 
                        not (answer.lower() == "yes" and "yes" in label_val.lower()) and 
                        not (answer.lower() == "no" and "no" in label_val.lower())):
                        
                        if is_claude_qa:
                            filled_logs.append(f"Radio '{question_text}' [FLAGGED MISMATCH] (pre-selected '{label_val}' differs from Claude suggestion '{answer}')")
                        else:
                            radios = fieldset.query_selector_all("input[type='radio']")
                            for radio in radios:
                                r_id = radio.get_attribute("id")
                                r_label = fieldset.query_selector(f"label[for='{r_id}']")
                                if r_label:
                                    val_low = r_label.inner_text().strip().lower()
                                    if answer.lower() == val_low or (answer.lower() == "yes" and "yes" in val_low) or (answer.lower() == "no" and "no" in val_low):
                                        radio.click()
                                        filled_logs.append(f"Radio '{question_text}' (overwritten/corrected from bank) selected '{val_low}'")
                                        break
                    else:
                        filled_logs.append(f"Radio '{question_text}' (pre-selected matches expected) -> '{label_val}'")
                else:
                    # Radio not selected
                    radios = fieldset.query_selector_all("input[type='radio']")
                    for radio in radios:
                        radio_id = radio.get_attribute("id")
                        radio_label = fieldset.query_selector(f"label[for='{radio_id}']")
                        if radio_label:
                            label_val = radio_label.inner_text().strip().lower()
                            if answer.lower() == label_val or (answer.lower() == "yes" and "yes" in label_val) or (answer.lower() == "no" and "no" in label_val):
                                radio.click()
                                filled_logs.append(f"Radio '{question_text}' selected '{label_val}'")
                                break
        except Exception as e:
            pass
            
    return filled_logs

def run_apply_assist(job_id: str):
    # Load metadata
    con = sqlite3.connect(DB_PATH)
    cursor = con.cursor()
    cursor.execute("SELECT url, screening_qa, title, company FROM jobs WHERE job_id = ?", (job_id,))
    row = cursor.fetchone()
    if not row:
        con.close()
        sys.exit(f"Job ID {job_id} not found.")
    url, screening_qa_raw, title, company = row
    con.close()
    
    screening_qa = json.loads(screening_qa_raw) if screening_qa_raw else []
    bank = load_answer_bank()
    
    print(f"Connecting to browser CDP to fill application for {title} at {company}...")
    with sync_playwright() as p:
        try:
            browser = p.chromium.connect_over_cdp("http://localhost:9222")
        except Exception as e:
            sys.exit(
                f"Error: Connection to Chrome on port 9222 failed.\n"
                f"Please run Chrome with remote debugging on, e.g.:\n"
                f"  chrome.exe --remote-debugging-port=9222 --user-data-dir=\"C:\\temp\\chrome-profile\""
            )
            
        context = browser.contexts[0]
        
        # Locate the tab
        import re
        job_key = None
        m = re.search(r"jobs/view/(\d+)", url)
        if m:
            job_key = m.group(1)
            
        page = None
        for p_tab in context.pages:
            url_low = p_tab.url.lower()
            if url.lower() in url_low or (job_key and job_key in url_low):
                page = p_tab
                break
                
        if not page:
            print(f"Job URL tab not found in browser. Opening a new tab for: {url}")
            page = context.new_page()
            page.goto(url, wait_until="domcontentloaded", timeout=45000)
            
        page.bring_to_front()
        page.wait_for_timeout(1000)
        
        # Click Easy Apply if modal isn't open
        easy_apply_btn = page.query_selector("button.jobs-apply-button[aria-label*='Easy Apply']")
        if easy_apply_btn and easy_apply_btn.is_visible():
            print("Clicking Easy Apply...")
            easy_apply_btn.click()
            page.wait_for_timeout(2000)
            
        # Wizard loop
        iterations = 0
        while iterations < 15:
            iterations += 1
            page.wait_for_timeout(1000)
            
            # Check for CAPTCHA/Checkpoint/Sign-In Wall using centralized non-polling guard
            try:
                if not guard_against_checkpoint(page):
                    print("⚠️ Guard reported page is still blocked. Aborting application step.")
                    break
            except CheckpointPaused as e:
                print(f"\n⚠️ {e}")
                print("Closing apply assist. Resolve the challenge and click 'Assist Apply' again to resume.")
                break
            
            # 3. Check if we hit review/submit step
            submit_btn = page.query_selector("button[aria-label='Submit application']")
            if submit_btn and submit_btn.is_visible():
                print("\n🏁 Hit final submit page. Halting for user review!")
                page.bring_to_front()
                break
                
            # 4. Fill the page fields
            filled = fill_form_page(page, bank, screening_qa)
            if filled:
                print("\n📝 Auto-filled on this page:")
                for item in filled:
                    print(f"  {item}")
            
            # 5. Click next/review
            next_btn = page.query_selector("button[aria-label='Continue to next step']")
            review_btn = page.query_selector("button[aria-label='Review your application']")
            
            if next_btn and next_btn.is_visible():
                print("Clicking 'Next'...")
                next_btn.click()
            elif review_btn and review_btn.is_visible():
                print("Clicking 'Review'...")
                review_btn.click()
            else:
                print("No next button found or reached the end of auto-steps.")
                break
                
        print("\n✅ Apply assist completed. Please verify the details on your Chrome window and submit manually!")

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Attended application assistant.")
    ap.add_argument("--id", required=True, help="Job ID in SQLite database")
    args = ap.parse_args()
    
    try:
        run_apply_assist(args.id)
    except Exception as e:
        print(f"❌ Error during apply assist: {e}", file=sys.stderr)
        sys.exit(1)
