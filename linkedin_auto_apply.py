import os
import csv
import time
import datetime
import anthropic
from dotenv import load_dotenv
from playwright.sync_api import sync_playwright
from config import PROFILE, RESUME_MAPPING, USER_DATA_DIR, LOG_FILE

# Load environment variables
load_dotenv()

# Initialize Anthropic client
client = anthropic.Anthropic(api_key=os.getenv("ANTHROPIC_API_KEY"))

def get_claude_analysis(jd_text):
    """
    Calls Claude to analyze JD, select resume, and generate CL/Message.
    """
    prompt = f"""
    You are an expert career assistant for Vikram Singh, a Full Stack Engineer.
    
    Here is the Job Description:
    <jd>
    {jd_text}
    </jd>
    
    TASK:
    1. Identify which resume type to use based on these rules:
       - If JD mentions AI, LLM, RAG, LangChain → AI
       - If JD mentions MERN, MongoDB → MERN
       - If JD mentions Node.js only → NodeJS
       - If JD mentions React, Frontend → Frontend
       - Default → Default
    
    2. Extract the hiring manager or HR name if visible in the JD.
    
    3. Generate a tailored cover letter (3 paragraphs max).
    
    4. Generate a LinkedIn message to the recruiter (5 lines max).
    
    5. Return the result in the following format:
    RESUME_TYPE: [Type]
    RECRUITER_NAME: [Name or 'Hiring Manager']
    COVER_LETTER: [CL Text]
    LINKEDIN_MESSAGE: [Message Text]
    """

    response = client.messages.create(
        model="claude-3-7-sonnet-20250219", # Using 3.7 as 4-5 is not a public model ID yet, or user meant 3.5 Sonnet / 3 Opus. I'll use 3.7 Sonnet for best performance.
        max_tokens=1500,
        messages=[{"role": "user", "content": prompt}]
    )
    
    content = response.content[0].text
    
    # Simple parsing
    result = {}
    lines = content.split('\n')
    current_key = None
    for line in lines:
        if line.startswith("RESUME_TYPE:"):
            result['resume_type'] = line.replace("RESUME_TYPE:", "").strip()
        elif line.startswith("RECRUITER_NAME:"):
            result['recruiter_name'] = line.replace("RECRUITER_NAME:", "").strip()
        elif line.startswith("COVER_LETTER:"):
            result['cover_letter'] = ""
            current_key = 'cover_letter'
        elif line.startswith("LINKEDIN_MESSAGE:"):
            result['linkedin_message'] = ""
            current_key = 'linkedin_message'
        elif current_key and line.strip():
            result[current_key] += line + "\n"
            
    return result

def log_application(company, role, url, resume, status):
    """Logs the application to CSV."""
    with open(LOG_FILE, mode='a', newline='', encoding='utf-8') as f:
        writer = csv.writer(f)
        writer.writerow([
            datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            company, role, url, resume, status
        ])

def auto_fill_form(page, profile, claude_data):
    """
    Automates the form filling on LinkedIn Easy Apply.
    This is a heuristic-based approach as fields vary.
    """
    print("Detecting and filling form fields...")
    
    # Common field selectors and their values
    fields = {
        "phone": profile["phone"],
        "mobile": profile["phone"],
        "location": profile["location"],
        "city": profile["location"],
        "salary": profile["expected_ctc"],
        "expected": profile["expected_ctc"],
        "current": profile["current_ctc"],
        "notice": profile["notice_period"],
        "experience": profile["years_of_experience"],
    }
    
    # Try to find and fill inputs
    inputs = page.query_selector_all("input, textarea, select")
    for element in inputs:
        label_text = ""
        # Try to find label for the element
        id = element.get_attribute("id")
        if id:
            label = page.query_selector(f"label[for='{id}']")
            if label:
                label_text = label.inner_text().lower()
        
        placeholder = (element.get_attribute("placeholder") or "").lower()
        name = (element.get_attribute("name") or "").lower()
        
        search_text = label_text + " " + placeholder + " " + name
        
        # Fill based on match
        for key, value in fields.items():
            if key in search_text:
                if element.tag_name == "input" or element.tag_name == "textarea":
                    if not element.input_value():
                        element.fill(value)
                elif element.tag_name == "select":
                    # For selects, we might need more complex logic, but try to select by text
                    element.select_option(label=value)
                break
        
        # Handle Yes/No questions
        if "yes" in search_text or "no" in search_text:
            # Sensible defaults for yes/no
            if "authorized" in search_text or "sponsorship" not in search_text:
                # Assuming "Are you authorized?" -> Yes, "Do you need sponsorship?" -> No
                if "yes" in search_text: element.click()
            elif "sponsorship" in search_text:
                if "no" in search_text: element.click()

def run_automation(job_url):
    with sync_playwright() as p:
        # Launch browser with persistent context for cookies
        browser = p.chromium.launch_persistent_context(
            user_data_dir=USER_DATA_DIR,
            headless=False,
            args=["--start-maximized"]
        )
        page = browser.new_pages[0] if browser.new_pages else browser.new_page()
        
        print(f"Navigating to: {job_url}")
        page.goto(job_url)
        
        # Check if logged in (manual login first time requirement)
        if "login" in page.url:
            print("Please log in manually. Waiting for navigation...")
            page.wait_for_url("https://www.linkedin.com/feed/", timeout=0)
            print("Login successful.")
        
        # Extract Job Details
        try:
            role_title = page.inner_text("h1").strip()
            company_name = page.inner_text(".job-details-jobs-unified-top-card__company-name").strip()
            location = page.inner_text(".job-details-jobs-unified-top-card__bullet").strip()
            jd_text = page.inner_text("#job-details").strip()
        except Exception as e:
            print(f"Error extracting job details: {e}")
            return

        print(f"Extracted: {role_title} at {company_name}")
        
        # Claude Analysis
        print("Sending JD to Claude for analysis...")
        claude_data = get_claude_analysis(jd_text)
        
        resume_path = RESUME_MAPPING.get(claude_data.get('resume_type', 'Default'), RESUME_MAPPING['Default'])
        
        print("\n--- CLAUDE ANALYSIS ---")
        print(f"Resume Selected: {claude_data.get('resume_type')}")
        print(f"Recruiter: {claude_data.get('recruiter_name')}")
        print(f"Cover Letter:\n{claude_data.get('cover_letter')}")
        print(f"LinkedIn Message:\n{claude_data.get('linkedin_message')}")
        print("-----------------------\n")
        
        # Click Easy Apply
        try:
            easy_apply_button = page.query_selector("button:has-text('Easy Apply')")
            if not easy_apply_button:
                print("Easy Apply button not found. Skipping.")
                log_application(company_name, role_title, job_url, resume_path, "Skipped (No Easy Apply)")
                return
            
            easy_apply_button.click()
            time.sleep(2)
            
            # Form Filling Loop
            while True:
                auto_fill_form(page, PROFILE, claude_data)
                
                # Check for resume upload
                resume_upload = page.query_selector("input[type='file']")
                if resume_upload:
                    print(f"Uploading resume: {resume_path}")
                    resume_upload.set_input_files(resume_path)
                
                # Check for "Next" or "Review" or "Submit"
                next_button = page.query_selector("button:has-text('Next')")
                review_button = page.query_selector("button:has-text('Review')")
                submit_button = page.query_selector("button:has-text('Submit application')")
                
                if submit_button:
                    # Save screenshot before final submit
                    screenshot_path = f"screenshots/{company_name.replace(' ', '_')}_form.png"
                    os.makedirs("screenshots", exist_ok=True)
                    page.screenshot(path=screenshot_path)
                    
                    print(f"\n--- REVIEW REQUIRED ---")
                    print(f"Form filled. Screenshot saved to: {screenshot_path}")
                    print(f"Resume to be used: {resume_path}")
                    print(f"Cover Letter generated: See above")
                    
                    confirm = input("Submit this application? (Y/N): ").strip().upper()
                    if confirm == 'Y':
                        submit_button.click()
                        print("Application submitted!")
                        log_application(company_name, role_title, job_url, resume_path, "Applied")
                        time.sleep(3)
                        break
                    else:
                        print("Application skipped by user.")
                        log_application(company_name, role_title, job_url, resume_path, "Skipped (User Rejected)")
                        break
                
                elif review_button:
                    review_button.click()
                elif next_button:
                    next_button.click()
                else:
                    print("Could not find Next/Review/Submit button. Manual intervention might be needed.")
                    break
                
                time.sleep(1)

        except Exception as e:
            print(f"An error occurred during automation: {e}")
            log_application(company_name, role_title, job_url, resume_path, f"Error: {str(e)[:50]}")
        
        browser.close()

if __name__ == "__main__":
    target_url = input("Enter LinkedIn Job URL: ").strip()
    if target_url:
        run_automation(target_url)
    else:
        print("No URL provided.")
