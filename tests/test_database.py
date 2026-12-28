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

    def test_atomic_guard(self):
        q="INSERT INTO guarded_requests VALUES(?,?,?,?,?,?,?,?,?)"
        self.db.execute(q,("w1","r1","2026-12",1,5,10,10,100,8))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(q,("w1","r1","2026-12",1,5,10,10,100,8))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(q,("w2","r2","2026-12",0,4,10,10,100,8))
        self.assertIsNone(self.db.execute("SELECT * FROM usage_periods WHERE workspace_id='w2'").fetchone())
        self.assertEqual(self.db.execute("SELECT reserved_cost_micros FROM platform_usage").fetchone(),(5,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM guarded_requests").fetchone(),(1,))
        self.assertEqual(self.db.execute("SELECT ai_requests,search_requests,reserved_cost_micros FROM usage_periods WHERE workspace_id='w1'").fetchone(),(1,1,5))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(q,("w1","r3","2026-12",0,1,1,10,100,8))
        self.assertEqual(self.db.execute("SELECT reserved_cost_micros FROM platform_usage").fetchone(),(5,))

    def test_search_exhaustion_rolls_back(self):
        q="INSERT INTO guarded_requests VALUES(?,?,?,?,?,?,?,?,?)"
        self.db.execute(q,("w1","s1","2026-12",1,5,10,1,100,100))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(q,("w1","s2","2026-12",1,5,10,1,100,100))
        self.assertEqual(self.db.execute("SELECT ai_requests,search_requests,reserved_cost_micros FROM usage_periods").fetchone(),(1,1,5))
        self.assertEqual(self.db.execute("SELECT count(*) FROM guarded_requests").fetchone(),(1,))

    def test_workspace_cost_ceiling(self):
        q="INSERT INTO guarded_requests VALUES(?,?,?,?,?,?,?,?,?)"
        self.db.execute(q,("w1","c1","2026-12",0,5,10,10,8,100))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(q,("w1","c2","2026-12",0,4,10,10,8,100))
        self.assertEqual(self.db.execute("SELECT reserved_cost_micros FROM platform_usage").fetchone(),(5,))

    def test_monthly_allowance_resets(self):
        q="INSERT INTO guarded_requests VALUES(?,?,?,?,?,?,?,?,?)"
        self.db.execute(q,("w1","m1","2026-12",0,5,1,0,5,5))
        self.db.execute(q,("w1","m2","2027-01",0,5,1,0,5,5))
        self.assertEqual(self.db.execute("SELECT count(*) FROM usage_periods").fetchone(),(2,))

    def test_member_cannot_read_owner_documents(self):
        self.db.execute("INSERT INTO memberships VALUES('w1','b','member')")
        q="SELECT d.payload FROM workspace_documents d JOIN memberships m ON m.workspace_id=d.workspace_id WHERE m.account_id=? AND d.workspace_id=? AND d.document_key=? AND m.role IN ('owner','admin')"
        self.assertIsNone(self.db.execute(q,("b","w1","customers")).fetchone())

    def test_signing_snapshot_cannot_be_rewritten_or_revived(self):
        q = "INSERT INTO signature_requests(id,workspace_id,created_by,source_document_id,document_name,document_body,document_sha256,recipient_email,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)"
        args = ("s1","w1","a","doc1","Agreement","Original terms","a"*64,"b@example.test",100,200)
        self.db.execute(q,args)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE signature_requests SET document_body='Changed' WHERE id='s1'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE signature_requests SET signed_at=150,signed_by='a',signer_name='Alice',consent_version='bc-sign-v1' WHERE id='s1'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE signature_requests SET signed_at=150,signed_by='b',signer_name='Bob',consent_version='bc-sign-v1' WHERE id='s1'")
        self.db.execute("UPDATE signature_requests SET revoked_at=150 WHERE id='s1'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE signature_requests SET revoked_at=NULL WHERE id='s1'")
        self.assertEqual(self.db.execute("SELECT document_body,revoked_at,signed_at FROM signature_requests WHERE id='s1'").fetchone(),("Original terms",150,None))

    def test_booking_email_attempts_unique_and_default_disabled(self):
        self.db.execute("INSERT INTO booking_email_settings(workspace_id) VALUES('w1')")
        self.assertEqual(self.db.execute("SELECT enabled FROM booking_email_settings").fetchone(),(0,))
        self.db.execute("INSERT INTO booking_slots(id,workspace_id,starts_at,ends_at,service) VALUES('slot','w1',1000,2800,'Estimate')")
        self.db.execute("INSERT INTO booking_requests(id,workspace_id,slot_id,name,email,preferred_contact,created_at,updated_at) VALUES('req','w1','slot','Sam','sam@example.test','email',100,100)")
        q="INSERT INTO booking_email_attempts(request_id,kind,state,attempted_at) VALUES(?,?,?,?)"
        self.db.execute(q,('req','confirmation','sending',100))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(q,('req','confirmation','accepted',101))
        self.db.execute(q,('req','reminder','sending',200))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(q,('req','decline','sending',200))
        self.assertEqual(self.db.execute("SELECT count(*) FROM booking_email_attempts").fetchone(),(2,))
        self.db.execute("DELETE FROM booking_requests WHERE id='req'")
        self.assertEqual(self.db.execute("SELECT count(*) FROM booking_email_attempts").fetchone(),(0,))

    def test_lead_email_consent_and_single_attempt(self):
        self.db.execute("INSERT INTO lead_email_settings(workspace_id) VALUES('w1')")
        self.assertEqual(self.db.execute("SELECT enabled FROM lead_email_settings").fetchone(),(0,))
        self.db.execute("INSERT INTO website_leads(id,workspace_id,name,email,service_request,preferred_contact,status,created_at,updated_at) VALUES('lead','w1','Sam','sam@example.test','Estimate','email','contacted',100,100)")
        self.assertIsNone(self.db.execute("SELECT consent_at FROM lead_email_permissions WHERE lead_id='lead'").fetchone())
        self.db.execute("INSERT INTO lead_email_permissions(lead_id,consent_at) VALUES('lead',100)")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE lead_email_permissions SET withdrawn_at=99 WHERE lead_id='lead'")
        self.db.execute("UPDATE lead_email_permissions SET withdrawn_at=200 WHERE lead_id='lead'")
        q="INSERT INTO lead_email_attempts(lead_id,lead_revision,lead_status,state,attempted_at) VALUES(?,?,?,?,?)"
        self.db.execute(q,('lead',1,'contacted','uncertain',150))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(q,('lead',2,'quoted','sending',250))
        self.db.execute("DELETE FROM website_leads WHERE id='lead'")
        self.assertEqual(self.db.execute("SELECT count(*) FROM lead_email_permissions").fetchone(),(0,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM lead_email_attempts").fetchone(),(0,))

    def test_booking_cross_workspace_slot_reference_denied(self):
        self.db.execute("INSERT INTO booking_slots(id,workspace_id,starts_at,ends_at,service) VALUES('slot','w1',1000,2800,'Estimate')")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO booking_requests(id,workspace_id,slot_id,name,email,preferred_contact,created_at,updated_at) VALUES('req','w2','slot','Sam','sam@example.test','email',100,100)")

    def test_checkout_reservation_blocks_parallel_and_uncertain_sessions(self):
        q="INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)"
        self.db.execute(q,('attempt1','w1','a','professional','price_test',1500,100,100))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(q,('attempt2','w1','a','business','price_other',3900,101,101))
        self.db.execute("UPDATE checkout_attempts SET state='uncertain' WHERE id='attempt1'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(q,('attempt2','w1','a','business','price_other',3900,101,101))
        self.db.execute(q,('attempt3','w2','b','professional','price_test',1500,100,100))
        self.db.execute("UPDATE checkout_attempts SET state='expired' WHERE id='attempt1'")
        self.db.execute(q,('attempt2','w1','a','business','price_other',3900,101,101))

    def test_checkout_open_session_requires_provider_id(self):
        self.db.execute("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) VALUES('attempt1','w1','a','professional','price_test',1500,100,100)")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE checkout_attempts SET state='open' WHERE id='attempt1'")
        self.db.execute("UPDATE checkout_attempts SET state='open',provider_session_id='session1' WHERE id='attempt1'")
        self.assertEqual(self.db.execute("SELECT state,provider_session_id FROM checkout_attempts").fetchone(),('open','session1'))

    def _open_subscription_checkout(self, attempt='attempt1', workspace='w1', account='a'):
        self.db.execute("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES(?,?,?,'professional','price_test',1500,'open',?,100,100)",(attempt,workspace,account,'session-'+attempt))

    def _activate_subscription(self, attempt='attempt1', event='evt1', payment='pay1', customer='cus1', subscription='sub1'):
        self.db.execute("INSERT INTO initial_subscription_activations(attempt_id,event_id,payment_id,customer_id,subscription_id,paid_at,period_end,activated_at) VALUES(?,?,?,?,?,110,2592110,120)",(attempt,event,payment,customer,subscription))

    def test_initial_subscription_activation_is_atomic_and_unique(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        self.assertEqual(self.db.execute("SELECT plan_key,status,period_end FROM billing_accounts WHERE workspace_id='w1'").fetchone(),('professional','active',2592110))
        self.assertEqual(self.db.execute("SELECT workspace_id,purpose,gross_minor,status FROM payment_ledger WHERE provider_payment_id='pay1'").fetchone(),('w1','subscription',1500,'succeeded'))
        self.assertEqual(self.db.execute("SELECT state FROM checkout_attempts WHERE id='attempt1'").fetchone(),('completed',))
        self.assertEqual(self.db.execute("SELECT event_type FROM billing_events WHERE provider_event_id='evt1'").fetchone(),('initial_subscription_paid',))
        with self.assertRaises(sqlite3.IntegrityError):
            self._activate_subscription(event='evt2')
        self.assertEqual(self.db.execute("SELECT count(*) FROM payment_ledger").fetchone(),(1,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM billing_events").fetchone(),(1,))

    def test_initial_subscription_activation_rejects_cross_workspace_replay(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        self._open_subscription_checkout('attempt2','w2','b')
        for event,payment,customer,subscription in [('evt1','pay2','cus2','sub2'),('evt2','pay1','cus2','sub2'),('evt2','pay2','cus1','sub2'),('evt2','pay2','cus2','sub1')]:
            with self.assertRaises(sqlite3.IntegrityError):
                self._activate_subscription('attempt2',event,payment,customer,subscription)
        self.assertEqual(self.db.execute("SELECT count(*) FROM billing_accounts WHERE workspace_id='w2'").fetchone(),(0,))
        self.assertEqual(self.db.execute("SELECT state FROM checkout_attempts WHERE id='attempt2'").fetchone(),('open',))
        self.assertEqual(self.db.execute("SELECT count(*) FROM billing_events").fetchone(),(1,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM payment_ledger").fetchone(),(1,))

    def test_initial_subscription_activation_rechecks_owner_permission(self):
        self._open_subscription_checkout()
        self.db.execute("UPDATE memberships SET role='member' WHERE workspace_id='w1' AND account_id='a'")
        with self.assertRaises(sqlite3.IntegrityError):
            self._activate_subscription()
        self.assertEqual(self.db.execute("SELECT count(*) FROM initial_subscription_activations").fetchone(),(0,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM payment_ledger").fetchone(),(0,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM billing_accounts").fetchone(),(0,))

    def test_initial_subscription_activation_requires_open_checkout(self):
        self._open_subscription_checkout()
        self.db.execute("UPDATE checkout_attempts SET state='expired' WHERE id='attempt1'")
        with self.assertRaises(sqlite3.IntegrityError):
            self._activate_subscription()
        self.assertEqual(self.db.execute("SELECT count(*) FROM billing_events").fetchone(),(0,))

    def _record_renewal(self, event='evt2', payment='pay2', workspace='w1', amount=1500, previous=2592110):
        self.db.execute("INSERT INTO subscription_renewals(event_id,payment_id,workspace_id,customer_id,subscription_id,plan_key,price_id,amount_minor,previous_end,period_end,paid_at,recorded_at) VALUES(?,?,?,'cus1','sub1','professional','price_test',?,?,?,?,?)",(event,payment,workspace,amount,previous,previous+2592000,previous,previous+10))

    def test_paid_renewal_is_atomic_and_idempotent(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        self._record_renewal()
        self.assertEqual(self.db.execute("SELECT period_end FROM billing_accounts WHERE workspace_id='w1'").fetchone(),(5184110,))
        self.assertEqual(self.db.execute("SELECT gross_minor,status FROM payment_ledger WHERE provider_payment_id='pay2'").fetchone(),(1500,'succeeded'))
        with self.assertRaises(sqlite3.IntegrityError):
            self._record_renewal()
        self.assertEqual(self.db.execute("SELECT count(*) FROM payment_ledger").fetchone(),(2,))

    def test_invalid_renewal_cannot_change_billing_or_ledger(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        for kwargs in [{'event':'evt1'},{'payment':'pay1'},{'workspace':'w2'},{'amount':1},{'previous':2592111}]:
            with self.assertRaises(sqlite3.IntegrityError):
                self._record_renewal(**kwargs)
        self.assertEqual(self.db.execute("SELECT period_end FROM billing_accounts WHERE workspace_id='w1'").fetchone(),(2592110,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM payment_ledger").fetchone(),(1,))
        self.db.execute("UPDATE billing_accounts SET status='cancelled' WHERE workspace_id='w1'")
        with self.assertRaises(sqlite3.IntegrityError):
            self._record_renewal()
        self.assertEqual(self.db.execute("SELECT count(*) FROM subscription_renewals").fetchone(),(0,))

    def _approve_refund(self, review='review1', payment='pay1', requested=130, approved=140, workspace='w1'):
        self.db.execute("INSERT INTO refund_reviews(id,workspace_id,provider_payment_id,reason_category) VALUES(?,?,?,'satisfaction')",(review,workspace,payment))
        self.db.execute("INSERT INTO satisfaction_refund_approvals(review_id,approved_by,requested_at,approved_at) VALUES(?,'platform-admin',?,?)",(review,requested,approved))

    def _complete_refund(self, review='review1', payment='pay1', event='refund-event1', refund='refund1', account='a', amount=1500, completed=150, recorded=160):
        self.db.execute("INSERT INTO satisfaction_refund_completions(review_id,event_id,provider_refund_id,payment_id,account_id,amount_minor,completed_at,recorded_at) VALUES(?,?,?,?,?,?,?,?)",(review,event,refund,payment,account,amount,completed,recorded))

    def test_first_refund_preserves_session_and_restricts_paid_access(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        self.db.execute("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,'a',120,1000)",('a'*64,))
        self._approve_refund()
        self._complete_refund()
        self.assertEqual(self.db.execute("SELECT plan_key,status,provider_subscription_id FROM billing_accounts WHERE workspace_id='w1'").fetchone(),('free','free',None))
        self.assertEqual(self.db.execute("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pay1'").fetchone(),(1500,))
        self.assertEqual(self.db.execute("SELECT kind,starts_at,ends_at FROM account_restrictions WHERE account_id='a'").fetchone(),('paid_cooldown',160,5097760))
        self.assertEqual(self.db.execute("SELECT revoked_at FROM account_sessions WHERE account_id='a'").fetchone(),(None,))
        self.assertEqual(self.db.execute("SELECT status FROM refund_reviews WHERE id='review1'").fetchone(),('completed',))
        self.assertEqual(self.db.execute("SELECT count(*) FROM admin_audit").fetchone(),(2,))
        with self.assertRaises(sqlite3.IntegrityError):
            self._complete_refund(event='refund-event2')
        self.assertEqual(self.db.execute("SELECT count(*) FROM account_restrictions").fetchone(),(1,))

    def test_second_refund_permanently_restricts_account_and_revokes_sessions(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        self._approve_refund()
        self._complete_refund()
        # A fresh subscription after the first cooldown has expired.
        start=6000000
        self.db.execute("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('attempt2','w1','a','professional','price_test',1500,'open','session2',?,?)",(start,start))
        self.db.execute("INSERT INTO initial_subscription_activations(attempt_id,event_id,payment_id,customer_id,subscription_id,paid_at,period_end,activated_at) VALUES('attempt2','evt2','pay2','cus1','sub2',?,?,?)",(start+10,start+2592010,start+20))
        self.db.execute("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,'a',?,?)",('a'*64,start,start+3600))
        self.db.execute("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,'b',?,?)",('b'*64,start,start+3600))
        self._approve_refund('review2','pay2',start+30,start+40)
        self._complete_refund('review2','pay2','refund-event2','refund2',completed=start+50,recorded=start+60)
        self.assertEqual(self.db.execute("SELECT kind,ends_at FROM account_restrictions WHERE review_id='review2'").fetchone(),('permanent',None))
        self.assertIsNotNone(self.db.execute("SELECT revoked_at FROM account_sessions WHERE account_id='a'").fetchone()[0])
        self.assertIsNone(self.db.execute("SELECT revoked_at FROM account_sessions WHERE account_id='b'").fetchone()[0])
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,'a',?,?)",('c'*64,start+61,start+3600))

    def test_invalid_refund_does_not_change_ledger_or_restrict_account(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        self._approve_refund()
        for kwargs in [{'amount':1499},{'account':'b'},{'completed':139},{'payment':'other'},{'event':'evt1'}]:
            with self.assertRaises(sqlite3.IntegrityError):
                self._complete_refund(**kwargs)
        self.assertEqual(self.db.execute("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pay1'").fetchone(),(0,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM account_restrictions").fetchone(),(0,))
        self.assertEqual(self.db.execute("SELECT status FROM billing_accounts WHERE workspace_id='w1'").fetchone(),('active',))

    def test_guarantee_approval_rejects_late_and_non_satisfaction_requests(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        self.db.execute("INSERT INTO refund_reviews(id,workspace_id,provider_payment_id,reason_category) VALUES('review1','w1','pay1','satisfaction')")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO satisfaction_refund_approvals VALUES('review1','platform-admin',1209711,1209712)")
        self.db.execute("UPDATE refund_reviews SET reason_category='billing_error' WHERE id='review1'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO satisfaction_refund_approvals VALUES('review1','platform-admin',130,140)")
        self.assertEqual(self.db.execute("SELECT status FROM refund_reviews WHERE id='review1'").fetchone(),('pending',))
        self.assertEqual(self.db.execute("SELECT count(*) FROM admin_audit").fetchone(),(0,))

    def _notice(self, kind, observed, event='notice1'):
        self.db.execute("INSERT INTO subscription_notices(event_id,workspace_id,customer_id,subscription_id,kind,observed_at,recorded_at,paid_period_end) VALUES(?,'w1','cus1','sub1',?,?,?,2592110)",(event,kind,observed,observed+1))

    def test_normal_cancellation_allows_new_checkout_and_preserves_history(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        self._notice('cancel_scheduled',200)
        self.assertEqual(self.db.execute("SELECT status,period_end FROM billing_accounts WHERE workspace_id='w1'").fetchone(),('active',2592110))
        with self.assertRaises(sqlite3.IntegrityError):
            self._notice('ended',2592109,'early')
        self._notice('ended',2592110,'ended')
        self.assertEqual(self.db.execute("SELECT plan_key,status,provider_customer_id,provider_subscription_id,period_end FROM billing_accounts WHERE workspace_id='w1'").fetchone(),('free','free','cus1',None,None))
        start=2592120
        self.db.execute("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('attempt2','w1','a','professional','price_test',1500,'open','session2',?,?)",(start,start))
        self.db.execute("INSERT INTO initial_subscription_activations VALUES('attempt2','evt2','pay2','cus1','sub2',?,?,?)",(start+10,start+2592010,start+20))
        self.assertEqual(self.db.execute("SELECT provider_subscription_id,status FROM billing_accounts").fetchone(),('sub2','active'))
        self.assertEqual(self.db.execute("SELECT count(*) FROM payment_ledger").fetchone(),(2,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM account_restrictions").fetchone(),(0,))
        with self.assertRaises(sqlite3.IntegrityError):
            self._notice('ended',start+30,'stale')

    def test_pending_refund_prevents_automatic_subscription_release(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        self._approve_refund()
        self._notice('ended',2592110)
        self.assertEqual(self.db.execute("SELECT status,provider_subscription_id FROM billing_accounts").fetchone(),('cancelled','sub1'))
        self.assertEqual(self.db.execute("SELECT status FROM refund_reviews").fetchone(),('approved',))

    def test_normal_cancellation_does_not_clear_account_restrictions(self):
        self._open_subscription_checkout()
        self._activate_subscription()
        self.db.execute("INSERT INTO account_restrictions(id,account_id,kind,reason,approved_by,starts_at) VALUES('ban1','a','permanent','confirmed_fraud','admin',200)")
        self._notice('ended',2592110)
        self.assertEqual(self.db.execute("SELECT kind FROM account_restrictions WHERE account_id='a'").fetchone(),('permanent',))
        self._open_subscription_checkout('attempt2')
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO initial_subscription_activations VALUES('attempt2','evt2','pay2','cus1','sub2',2592120,5184120,2592130)")
        self.assertEqual(self.db.execute("SELECT count(*) FROM payment_ledger").fetchone(),(1,))

    def test_live_risk_and_settlement_isolated_from_sandbox_and_no_automatic_ban(self):
        self.db.execute("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('live1','w1','a','business','price_live_fixture',2900,'open','cs_live_fixture',100,100)")
        self._activate_subscription(attempt='live1',event='evt_live',payment='pi_live',customer='cus_live',subscription='sub_live')
        self._open_subscription_checkout('test2','w2','b')
        self._activate_subscription(attempt='test2',event='evt_test',payment='pi_test',customer='cus_test',subscription='sub_test')
        risk="INSERT INTO live_payment_risk_observations VALUES(?,?,?,?,?,?,?,?,?,?)"
        self.db.execute(risk,('evt_risk','pi_live','ch_live','issfr_live','fraud_warning','actionable',2900,0,130,131))
        self.assertEqual(self.db.execute("SELECT event_type FROM billing_events WHERE provider_event_id='evt_risk'").fetchone(),('live_payment_risk_observed',))
        self.assertEqual(self.db.execute("SELECT count(*) FROM account_restrictions").fetchone(),(0,))
        self.assertEqual(self.db.execute("SELECT status,refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_live'").fetchone(),('succeeded',0))
        for values in [
            ('evt_other','pi_test','ch_test','du_test','dispute','needs_response',1500,0,130,131),
            ('evt_other','pi_live','ch_different','issfr_live','fraud_warning','not_actionable',2900,0,132,133),
            ('evt_other','pi_live','ch_live','re_live','refund','succeeded',2901,2900,132,133),
            ('evt_risk','pi_live','ch_live','re_live','refund','pending',2900,0,132,133)
        ]:
            with self.assertRaises(sqlite3.IntegrityError):
                self.db.execute(risk,values)
        settlement="INSERT INTO live_payment_settlement_observations VALUES(?,?,?,?,?,?,?,?,?,?)"
        self.db.execute(settlement,('settle1','pi_live','ch_live','txn_live',2900,100,2800,'available',200,210))
        for values in [
            ('settle2','pi_test','ch_test','txn_test',1500,50,1450,'available',200,210),
            ('settle2','pi_live','ch_other','txn_other',2900,100,2800,'available',200,210),
            ('settle2','pi_live','ch_live','txn_live',2900,100,2900,'available',200,210)
        ]:
            with self.assertRaises(sqlite3.IntegrityError):
                self.db.execute(settlement,values)
        for sql in ["DELETE FROM live_payment_risk_observations", "UPDATE live_payment_risk_observations SET provider_status='not_actionable'", "DELETE FROM live_payment_settlement_observations"]:
            with self.assertRaises(sqlite3.IntegrityError):
                self.db.execute(sql)
        self.assertEqual(self.db.execute("SELECT count(*) FROM live_payment_risk_observations").fetchone(),(1,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM live_payment_settlement_observations").fetchone(),(1,))
