"""
checkpoint.py — stop-and-yield guard for LinkedIn security checkpoints.

Import this in BOTH apply_assist.py and scrape_attended.py and call
`guard_against_checkpoint(page)` right before any automated action on the page
(before filling a form field, before extracting JD text).

Design principles (these are the whole point — don't "optimize" them away):
  - DETECT once, then STOP. No tight polling of a live challenge page — a script
    probing the DOM every 2s while a CAPTCHA is up is itself a bot signal.
  - RESUME only on an explicit human action. The human gesture that satisfies the
    checkpoint must sit directly before the next automated step, or "attended"
    has quietly become "unattended".
  - The wait blocks on YOUR input (console Enter, or a dashboard "Continue" click),
    never on a page-state poll. After you confirm, we re-check exactly ONCE; if the
    challenge is still up, we abort rather than loop.

Works with sync Playwright `Page` objects (the usual CDP-attended setup).
"""

from __future__ import annotations
import sys

# URL fragments that indicate a checkpoint / challenge / login wall.
CHECKPOINT_URL_MARKERS = (
    "/checkpoint/", "/challenge/", "/authwall",
    "linkedin.com/login", "/uas/login", "/uas/consumer-email-challenge",
)

# DOM selectors that indicate a challenge or sign-in form on the current page.
CHECKPOINT_DOM_SELECTORS = (
    ".challenge-container", "#captcha-internal", "iframe[src*='captcha']",
    "form.login__form", "input[name='session_password']",
    "[data-test-id*='challenge']", "[class*='challenge']",
)


class CheckpointPaused(Exception):
    """Raised when a checkpoint is detected and no interactive confirmation is
    available (e.g. running under the dashboard). The caller — typically a FastAPI
    route — should catch this, surface the message to the user, and only re-invoke
    the action after the user clicks an explicit 'I've resolved it, continue'."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"LinkedIn checkpoint detected ({reason}); paused for human.")


def is_checkpoint(page) -> tuple[bool, str]:
    """Return (detected, reason). Reads the page exactly once — no looping."""
    try:
        url = (page.url or "").lower()
    except Exception:
        url = ""
    for marker in CHECKPOINT_URL_MARKERS:
        if marker in url:
            return True, f"url::{marker}"
    for sel in CHECKPOINT_DOM_SELECTORS:
        try:
            if page.locator(sel).count() > 0:
                return True, f"dom::{sel}"
        except Exception:
            continue
    return False, ""


def _print_checkpoint_banner(reason: str) -> None:
    print(
        "\n" + "=" * 64 +
        "\n  SECURITY CHECKPOINT / CAPTCHA DETECTED"
        f"\n  ({reason})"
        "\n  The script has STOPPED and is not touching the page."
        "\n  Resolve the challenge yourself in the Chrome window."
        "\n" + "=" * 64,
        file=sys.stderr,
    )


def guard_against_checkpoint(page, *, confirm=None) -> bool:
    """Block automated progress if the page is on a checkpoint.

    Returns True when the page is clear and it's safe to proceed.
    Raises CheckpointPaused if a checkpoint is up and there's no way to ask a human.

    `confirm`: optional zero-arg callable that BLOCKS until the human signals they
    have resolved the challenge (e.g. the dashboard passes a function that waits on
    a 'Continue' click). If omitted, we wait on console Enter. We never poll the page
    to decide when to resume — only the human decides that.
    """
    detected, reason = is_checkpoint(page)
    if not detected:
        return True  # clear — proceed

    _print_checkpoint_banner(reason)

    # Wait on an explicit HUMAN action, not on page state.
    if confirm is not None:
        confirm()  # dashboard-supplied: blocks until the user clicks "Continue"
    elif sys.stdin and sys.stdin.isatty():
        input("  After you've resolved it in Chrome, press Enter to continue... ")
    else:
        # No console and no confirm hook (e.g. dashboard route): hand back up the
        # stack so the UI can show the banner and gate the retry behind a click.
        raise CheckpointPaused(reason)

    # Re-check exactly ONCE after the human says they're done. No loop.
    still_blocked, reason2 = is_checkpoint(page)
    if still_blocked:
        print(
            f"  Still on a checkpoint ({reason2}) — stopping. "
            "Re-run the action once the page is fully clear.",
            file=sys.stderr,
        )
        return False  # caller should abort this action; human can re-trigger it

    return True
