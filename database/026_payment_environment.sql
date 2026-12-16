-- Empty by default, including on production. An administrator may provision
-- the marker only in a dedicated staging database after verifying its identity.
CREATE TABLE IF NOT EXISTS payment_sandbox_environment (
 id INTEGER PRIMARY KEY CHECK(id=1),
 origin TEXT NOT NULL CHECK(length(origin) BETWEEN 1 AND 200),
 purpose TEXT NOT NULL CHECK(purpose='isolated_test_only')
);
