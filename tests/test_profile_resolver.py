import unittest
from unittest.mock import patch

from app.agents.profile_resolver import extract_visible_contact_details


class ContactExtractionTests(unittest.TestCase):
    def test_ignores_page_counts_and_linkedin_tracking_urls(self):
        text = """LINKEDIN PROFILE PAGE TEXT:
201 19 21
3 206 24 5
https://lnkd.in/d6rSRdXG
https://media.licdn.com/profile-displayphoto.jpg

LINKEDIN CONTACT INFO MODAL:
contact_trigger_found=False
contact_modal_opened=False
contact_trigger_label=
"""

        self.assertEqual(
            extract_visible_contact_details(text),
            {"visible_emails": [], "visible_phones": [], "visible_websites": []},
        )

    @patch("app.agents.profile_resolver._is_public_host", return_value=True)
    def test_accepts_labeled_phone_and_external_website_from_contact_modal(self, _public_host):
        text = """LINKEDIN PROFILE PAGE TEXT:
https://lnkd.in/noise
201 19 21

LINKEDIN CONTACT INFO MODAL:
contact_trigger_found=True
contact_modal_opened=True
contact_trigger_label=Contact info
Email
jane@example.com
Phone
+91 98765 43210
Website
https://janedoe.dev/about?utm_source=linkedin
"""

        result = extract_visible_contact_details(text)

        self.assertEqual(result["visible_emails"], ["jane@example.com"])
        self.assertEqual(result["visible_phones"], ["+91 98765 43210"])
        self.assertEqual(result["visible_websites"], ["https://janedoe.dev/about"])

    def test_unlabeled_digit_groups_are_not_phones(self):
        result = extract_visible_contact_details("Stats\n201 19 21\n3 206 24 5")
        self.assertEqual(result["visible_phones"], [])


if __name__ == "__main__":
    unittest.main()
