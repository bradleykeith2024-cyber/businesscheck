-- Atomic reservation via a single INSERT and SQLite trigger.
-- Caller must supply verified workspace and server-derived limits.
CREATE TABLE IF NOT EXISTS guarded_requests (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 request_id TEXT NOT NULL,
 period_key TEXT NOT NULL,
 search_count INTEGER NOT NULL CHECK(search_count IN (0,1)),
 cost INTEGER NOT NULL CHECK(cost>=0),
 ai_limit INTEGER NOT NULL CHECK(ai_limit>0),
 search_limit INTEGER NOT NULL CHECK(search_limit>=0),
 workspace_ceiling INTEGER NOT NULL CHECK(workspace_ceiling>=0),
 platform_ceiling INTEGER NOT NULL CHECK(platform_ceiling>=0),
 PRIMARY KEY(workspace_id,request_id)
);
CREATE TRIGGER IF NOT EXISTS guarded_request_reserve AFTER INSERT ON guarded_requests
BEGIN
 SELECT CASE WHEN NEW.search_count>NEW.search_limit OR NEW.cost>NEW.workspace_ceiling OR NEW.cost>NEW.platform_ceiling THEN RAISE(ABORT,'allowance exhausted') END;
 INSERT INTO usage_periods(workspace_id,period_key,ai_requests,search_requests,reserved_cost_micros)
 VALUES(NEW.workspace_id,NEW.period_key,1,NEW.search_count,NEW.cost)
 ON CONFLICT(workspace_id,period_key) DO UPDATE SET ai_requests=ai_requests+1,search_requests=search_requests+NEW.search_count,reserved_cost_micros=reserved_cost_micros+NEW.cost
 WHERE ai_requests<NEW.ai_limit AND search_requests<=NEW.search_limit-NEW.search_count AND reserved_cost_micros<=NEW.workspace_ceiling-NEW.cost;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'workspace allowance exhausted') END;
 INSERT INTO platform_usage(period_key,reserved_cost_micros) VALUES(NEW.period_key,NEW.cost)
 ON CONFLICT(period_key) DO UPDATE SET reserved_cost_micros=reserved_cost_micros+NEW.cost
 WHERE reserved_cost_micros<=NEW.platform_ceiling-NEW.cost;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'platform allowance exhausted') END;
END;
