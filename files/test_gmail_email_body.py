#!/usr/bin/env module
# -*- coding: utf-8 -*-
import sys
import urllib.parse
from playwright.sync_api import sync_playwright
from bs4 import BeautifulSoup

def test_body():
    with sync_playwright() as p:
        try:
            browser = p.chromium.connect_over_cdp("http://localhost:9222")
        except Exception as e:
            print(f"Connection failed: {e}")
            return
            
        context = browser.contexts[0]
        page = None
        for p_tab in context.pages:
            if "mail.google.com" in p_tab.url.lower():
                page = p_tab
                break
        if not page:
            print("No Gmail tab found.")
            return
        
        print("Connected. URL:", page.url)
        
        # Find all tr.zA elements
        all_trs = page.locator('tr.zA').all()
        target_row = None
        for tr in all_trs:
            try:
                if tr.is_visible():
                    text = tr.text_content().lower()
                    if "linkedin" in text and "job" in text:
                        target_row = tr
                        break
            except:
                pass
                
        if not target_row:
            print("No visible LinkedIn alert email found on screen.")
            return
            
        subject_el = target_row.locator('span.bog').first
        subject = subject_el.text_content().strip() if subject_el.count() > 0 else "LinkedIn Alert"
        print(f"Clicking email subject: '{subject}'")
        if subject_el.count() > 0:
            subject_el.click(force=True)
        else:
            target_row.click(force=True)
            
        # Wait for email body content container
        page.wait_for_selector('.a3s.aiL', state='attached', timeout=15000)
        page.wait_for_timeout(2000)
        
        # Get outer HTML of all email body containers
        bodies = page.locator('.a3s.aiL').all()
        print(f"Found {len(bodies)} email body containers (.a3s.aiL).")
        
        for i, body in enumerate(bodies):
            html = body.inner_html()
            soup = BeautifulSoup(html, "html.parser")
            print(f"\n--- Email Body {i+1} Link Dump (Length: {len(html)} chars) ---")
            
            # Print a snippet of the HTML to make sure it contains text
            print("HTML Snippet:", html[:500].strip().replace('\n', ' '))
            
            links = soup.find_all("a", href=True)
            print(f"Total 'a' tags with href: {len(links)}")
            
            # Print the first 25 links
            for j, a in enumerate(links[:25]):
                href = a["href"]
                text = a.get_text(strip=True)
                decoded = urllib.parse.unquote(href)
                print(f"Link {j:02d}: text='{text}'")
                print(f"  raw href: {href}")
                print(f"  decoded : {decoded}")
                
        # Click back button to return to list
        back_btn = page.locator('div[title="Back to list"], div[aria-label="Back"]').first
        if back_btn.is_visible():
            back_btn.click(force=True)
        else:
            page.go_back()

if __name__ == "__main__":
    test_body()
