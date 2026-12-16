-- Public pages expose only explicitly published content, never workspace profiles.
CREATE TABLE IF NOT EXISTS website_lead_pages (
 workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
 slug TEXT NOT NULL UNIQUE CHECK(length(slug) BETWEEN 3 AND 80 AND slug NOT GLOB '*[^a-z0-9-]*'),
 business_name TEXT NOT NULL CHECK(length(trim(business_name)) BETWEEN 1 AND 120),
 service_summary TEXT NOT NULL DEFAULT '' CHECK(length(service_summary)<=500),
 service_area TEXT NOT NULL DEFAULT '' CHECK(length(service_area)<=160),
 phone TEXT NOT NULL DEFAULT '' CHECK(length(phone)<=30),
 trust_statement TEXT NOT NULL DEFAULT '' CHECK(length(trust_statement)<=300),
 privacy_url TEXT NOT NULL DEFAULT '' CHECK(length(privacy_url)<=500),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 updated_at INTEGER NOT NULL,
 CHECK(enabled=0 OR length(privacy_url)>0)
);
CREATE TABLE IF NOT EXISTS website_leads (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 phone TEXT NOT NULL DEFAULT '' CHECK(length(phone)<=40),
 email TEXT NOT NULL DEFAULT '' CHECK(length(email)<=254),
 service_request TEXT NOT NULL CHECK(length(trim(service_request)) BETWEEN 1 AND 1000),
 preferred_contact TEXT NOT NULL CHECK(preferred_contact IN ('phone','email')),
 status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','contacted','quoted','won','closed')),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 CHECK((preferred_contact='phone' AND length(phone)>0) OR (preferred_contact='email' AND length(email)>0))
);
CREATE INDEX IF NOT EXISTS website_leads_workspace_date ON website_leads(workspace_id,created_at DESC);
CREATE INDEX IF NOT EXISTS website_leads_workspace_status ON website_leads(workspace_id,status,created_at DESC);
