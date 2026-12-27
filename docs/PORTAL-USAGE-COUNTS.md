# Portal usage counts

The signed-in web portal counts page views using a first-party API. It increments
a daily counter for the portal's hostname in the existing Sadhana table.
Students, guardians, teachers and administrators are included. A view is a
navigation within the portal, not a unique visitor or a login session.

The counter contains only the academy, London calendar date and number of views.
The API uses the existing authenticated session for access control. It does not
save the token, account ID, page URL, role or a visitor identifier in the counter.
No Google tag is loaded for Sadhana by this feature. Browsers can pause counting
using Usage count preferences. Earlier Sadhana analytics refusals are respected.
The preference is stored locally on the browser.

Super admins can read the daily, seven-day, thirty-day and total counts in
Systems → Website analytics. Portal totals begin when this feature is deployed;
previous GA4 totals are not backfilled. Public website cards still use GA4.

Before production rollout, the organisation should confirm and document its
UK GDPR lawful basis, update its privacy information for students and guardians,
and review the Children's Code and operational logging/retention. The API uses
normal authentication and infrastructure, which can have separate operational
logs. The ICO's statistical purposes exception has conditions and is not an
automatic exemption for all analytics.
