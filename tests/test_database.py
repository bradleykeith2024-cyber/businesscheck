"""Run from repository root: python -m unittest discover -s tests -p 'test_database.py'."""
import sqlite3
import unittest
from pathlib import Path

class DatabaseTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys=ON")
        for path in sorted(Path("database").glob("[0-9]*.sql")):
            self.db.executescript(path.read_text(encoding="utf-8"))
        self.db.executemany("INSERT INTO accounts(id,email) VALUES(?,?)",[("a","a@example.test"),("b","b@example.test")])
        self.db.executemany("INSERT INTO workspaces(id,name) VALUES(?,?)",[("w1","One"),("w2","Two")])
        self.db.executemany("INSERT INTO memberships VALUES(?,?,?)",[("w1","a","owner"),("w2","b","owner")])
        self.db.execute("INSERT INTO workspace_documents(workspace_id,document_key,payload) VALUES('w1','customers','[]')")
    def tearDown(self):
        self.db.close()
    def test_isolation(self):
        q="SELECT d.payload,d.revision FROM workspace_documents d JOIN memberships m ON m.workspace_id=d.workspace_id WHERE m.account_id=? AND d.workspace_id=? AND d.document_key=? AND m.role IN ('owner','admin')"
        self.assertIsNone(self.db.execute(q,("b","w1","customers")).fetchone())
        self.assertEqual(self.db.execute(q,("a","w1","customers")).fetchone(),("[]",1))
    def test_revision_and_access(self):
        q="UPDATE workspace_documents SET payload=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND document_key=? AND revision=? AND EXISTS (SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role IN ('owner','admin'))"
        self.assertEqual(self.db.execute(q,("{}", "w1","customers",1,"w1","b")).rowcount,0)
        self.assertEqual(self.db.execute(q,("{}", "w1","customers",1,"w1","a")).rowcount,1)
        self.assertEqual(self.db.execute(q,("[]", "w1","customers",1,"w1","a")).rowcount,0)
    def test_combined_limit(self):
        q="INSERT INTO usage_periods(workspace_id,period_key,ai_requests,search_requests,reserved_cost_micros) VALUES(?,?,1,?,?) ON CONFLICT(workspace_id,period_key) DO UPDATE SET ai_requests=ai_requests+1,search_requests=search_requests+excluded.search_requests,reserved_cost_micros=reserved_cost_micros+excluded.reserved_cost_micros WHERE ai_requests<? AND search_requests<=? AND reserved_cost_micros<=?"
        args=("w1","2026-12",1,5,10,0,95)
        self.assertEqual(self.db.execute(q,args).rowcount,1)
        self.assertEqual(self.db.execute(q,args).rowcount,0)
        self.assertEqual(self.db.execute("SELECT ai_requests,search_requests,reserved_cost_micros FROM usage_periods").fetchone(),(1,1,5))
    def test_foreign_key(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO memberships VALUES('missing','a','owner')")
