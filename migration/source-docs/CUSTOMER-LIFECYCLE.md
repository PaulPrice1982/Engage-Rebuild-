# Suspend, delete and restore customers
Command Centre → Customers shows Current, Suspended and Deleted views, with search and actions on each row. The same actions are available inside customer workspaces.

Suspend blocks future customer portal/data requests and embedded-agent turns, pauses the assistant and invalidates pilot credentials and chat sessions. Data and role assignments are retained. Reactivate restores the previous assistant live/paused state; pilot credentials must be reissued. Native user accounts remain usable for other customers.

Delete requires typing the exact customer name. This is recoverable deletion: the customer moves to Deleted, access is blocked, the old embed key is invalidated and data is retained. User accounts and other customer assignments are not deleted. Restore makes the customer accessible again with the assistant paused. Review the workspace, issue pilot credentials if needed, and install the new embed code before activating. This is not a permanent data-erasure mechanism.

All lifecycle actions require a native platform-admin account. Current workspace lifecycle state is checked for customer data and agent access. A workspace access epoch prevents pilot credentials and conversations from becoming valid again after restoration/reactivation. Requests already executing and information already viewed cannot be recalled.
