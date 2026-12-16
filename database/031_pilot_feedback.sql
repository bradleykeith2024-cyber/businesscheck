-- Voluntary pilot feedback: no customer records, contact details or free text.
-- One replaceable self-reported response per workspace; deleting a workspace removes it.
CREATE TABLE IF NOT EXISTS pilot_feedback (
 workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
 profile_completed INTEGER NOT NULL CHECK(profile_completed IN (0,1)),
 customer_test_completed INTEGER NOT NULL CHECK(customer_test_completed IN (0,1)),
 quote_test_completed INTEGER NOT NULL CHECK(quote_test_completed IN (0,1)),
 job_test_completed INTEGER NOT NULL CHECK(job_test_completed IN (0,1)),
 ease INTEGER NOT NULL CHECK(ease BETWEEN 1 AND 5),
 return_intent TEXT NOT NULL CHECK(return_intent IN ('yes','maybe','no')),
 payment_interest TEXT NOT NULL CHECK(payment_interest IN ('yes','maybe','no','not_answered')),
 blocker TEXT NOT NULL CHECK(blocker IN ('none','login','navigation','profile','customers','quotes','jobs','other')),
 updated_at INTEGER NOT NULL CHECK(updated_at>=0)
);
