#!/usr/bin/env python3
import sys
from playwright.sync_api import sync_playwright

def test_dom():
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
        print("Title:", page.title())
        
        print("\nScanning all 'tr' elements in Gmail tab:")
        rows = page.locator('tr').all()
        print(f"Total 'tr' elements found: {len(rows)}")
        
        for i, row in enumerate(rows[:50]):
            try:
                classes = row.get_attribute("class") or ""
                role = row.get_attribute("role") or ""
                text = row.inner_text().strip().replace("\n", " ")[:80]
                print(f"Row {i:02d}: role='{role}', class='{classes}', text='{text}'")
            except Exception as e:
                print(f"Row {i:02d} error: {e}")

if __name__ == "__main__":
    test_dom()
