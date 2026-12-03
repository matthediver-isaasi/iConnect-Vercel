-- One-off, owner-approved LOCAL reconciliation only. Never invoke a provider,
-- release a worker, rebind a connection, alter frozen purchase evidence, or
-- disable a trigger. The separately verified manifest is an ignored build input.
-- Build with the exact approved CSV; rehearse with a final RAISE before commit.
-- Applied to verified DEST on 2026-12-03, managed version 20261203134403,
-- after a complete rollback rehearsal. Do not replay or widen the approved set.
DO $bnms_verified_adoption$
DECLARE
  manifest jsonb := $approved_manifest$__APPROVED_MANIFEST_JSON__$approved_manifest$::jsonb;
  tenant constant uuid := 'ff2df806-b321-4254-b651-3af11fccf1db';
  company constant text := '3d57dce6-2205-462f-abf6-9c7cbf00be23';
  bank constant text := 'd115eacc-1fa7-476d-844e-d3d7f07f5db5';
  approved_sha constant text := '8acdb97a3ff317d6dbe08a5331bd7564b8ef730f5c2c05242f5e85dda4022d41';
  candidate jsonb;
  q public.accounting_request_queue;
  p public.gocardless_payments;
  receipt jsonb;
  verified_payment jsonb;
  protected_payment jsonb;
  protected_request jsonb;
  other_payments text;
  other_requests text;
  other_settings text;
  existing_setting text;
  touched integer := 0;
  changed integer;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  PERFORM set_config('statement_timeout','30s',true);
  PERFORM pg_advisory_xact_lock(hashtextextended('bnms-approved-xero-payment-adoption',0));
  IF manifest->>'approvedCsvSha256' IS DISTINCT FROM approved_sha
    OR jsonb_array_length(manifest->'rows') IS DISTINCT FROM 14
    OR (manifest->>'observedAt')::timestamptz < clock_timestamp()-interval '10 minutes'
    OR (manifest->>'observedAt')::timestamptz > clock_timestamp()+interval '30 seconds'
    OR manifest#>>'{bank,id}' IS DISTINCT FROM bank
    OR manifest#>>'{bank,name}' IS DISTINCT FROM 'GoCardless-GBP'
    OR manifest#>>'{bank,status}' IS DISTINCT FROM 'ACTIVE'
    OR manifest#>>'{bank,type}' IS DISTINCT FROM 'BANK'
    OR manifest#>>'{bank,currency}' IS DISTINCT FROM 'GBP'
    OR (SELECT sum((r->>'amountMinor')::integer) FROM jsonb_array_elements(manifest->'rows') r) IS DISTINCT FROM 15770
    OR (SELECT count(DISTINCT r->>'requestId') FROM jsonb_array_elements(manifest->'rows') r) <> 14
    OR (SELECT count(DISTINCT r->>'paymentId') FROM jsonb_array_elements(manifest->'rows') r) <> 14
    OR (SELECT count(DISTINCT r#>>'{providerPayment,id}') FROM jsonb_array_elements(manifest->'rows') r) <> 14
  THEN RAISE EXCEPTION 'Approved manifest or fresh bank evidence mismatch'; END IF;
  IF NOT EXISTS(SELECT FROM tenant t WHERE t.id=tenant AND t.slug='bnms')
    OR NOT EXISTS(SELECT FROM tenant_accounting_settings s WHERE s.tenant_id=tenant AND s.active_provider='xero')
    OR (SELECT count(*) FROM xero_token t WHERE t.app_tenant_id=tenant)<>1
    OR NOT EXISTS(SELECT FROM xero_token t WHERE t.app_tenant_id=tenant
      AND t.id::text=manifest->>'currentConnectionId' AND t.tenant_id::text=company)
  THEN RAISE EXCEPTION 'BNMS accounting identity mismatch'; END IF;

  -- Capture every non-candidate row, not just the visible failures.
  SELECT md5(coalesce(string_agg(md5(to_jsonb(x)::text),'' ORDER BY x.id),''))
    INTO other_payments FROM gocardless_payments x WHERE x.tenant_id=tenant
      AND x.id::text NOT IN (SELECT r->>'paymentId' FROM jsonb_array_elements(manifest->'rows') r);
  SELECT md5(coalesce(string_agg(md5(to_jsonb(x)::text),'' ORDER BY x.id),''))
    INTO other_requests FROM accounting_request_queue x WHERE x.tenant_id=tenant
      AND x.id::text NOT IN (SELECT r->>'requestId' FROM jsonb_array_elements(manifest->'rows') r);
  SELECT md5(coalesce(string_agg(md5(to_jsonb(x)::text),'' ORDER BY x.id),''))
    INTO other_settings FROM system_settings x WHERE x.tenant_id=tenant
      AND x.setting_key<>'xero_gocardless_bank_account_code';
  IF (SELECT count(*) FROM system_settings s WHERE s.tenant_id=tenant
      AND s.setting_key='xero_gocardless_bank_account_code')>1
  THEN RAISE EXCEPTION 'Duplicate GoCardless bank settings'; END IF;
  SELECT s.setting_value INTO existing_setting FROM system_settings s WHERE s.tenant_id=tenant
    AND s.setting_key='xero_gocardless_bank_account_code' FOR UPDATE;
  IF FOUND AND existing_setting IS DISTINCT FROM 'GoCardless-GBP'
  THEN RAISE EXCEPTION 'GoCardless bank setting changed since approval'; END IF;

  FOR candidate IN SELECT value FROM jsonb_array_elements(manifest->'rows') ORDER BY value->>'requestId'
  LOOP
    SELECT * INTO STRICT q FROM accounting_request_queue x
      WHERE x.id=(candidate->>'requestId')::uuid AND x.tenant_id=tenant FOR UPDATE;
    SELECT * INTO STRICT p FROM gocardless_payments x
      WHERE x.id=(candidate->>'paymentId')::uuid AND x.tenant_id=tenant FOR UPDATE;
    IF md5(to_jsonb(q)::text) IS DISTINCT FROM candidate->>'requestDigest'
      OR md5(to_jsonb(p)::text) IS DISTINCT FROM candidate->>'paymentDigest'
      OR q.provider<>'xero' OR q.company_id<>company OR q.source_type<>'gocardless_payment'
      OR q.source_id<>p.id::text OR q.operation<>'payment' OR q.state<>'review'
      OR q.preparation_status<>'pending' OR q.resolved_snapshot IS NOT NULL
      OR q.invoice_status<>'done' OR q.payment_status<>'pending' OR q.link_status<>'pending'
      OR q.payment_result IS NOT NULL OR q.link_result IS NOT NULL
      OR q.lease_token IS NOT NULL OR q.lease_until IS NOT NULL
      OR q.snapshot#>>'{payment,bankSetting,value}' IS NOT NULL
      OR p.environment<>'live' OR p.status NOT IN ('confirmed','paid_out') OR p.accounting_sync_status<>'failed'
      OR p.gocardless_payment_id IS DISTINCT FROM candidate->>'collectionId'
      OR p.amount_minor IS DISTINCT FROM (candidate->>'amountMinor')::integer OR p.currency<>'GBP'
      OR q.snapshot#>>'{linkage,paymentId}' IS DISTINCT FROM p.id::text
      OR q.snapshot#>>'{existingInvoice,id}' IS DISTINCT FROM candidate#>>'{invoice,id}'
      OR q.invoice_result->>'id' IS DISTINCT FROM candidate#>>'{invoice,id}'
      OR coalesce(p.accounting_invoice_id,p.xero_invoice_id) IS DISTINCT FROM candidate#>>'{invoice,id}'
      OR NOT EXISTS(SELECT FROM membership_payment_plans mp JOIN membership_billing_agreements a
        ON a.id=mp.billing_agreement_id AND a.tenant_id=mp.tenant_id
        WHERE mp.id=p.plan_id AND mp.tenant_id=tenant AND mp.provider='gocardless' AND a.provider='gocardless'
          AND a.id::text=q.snapshot#>>'{linkage,agreementId}')
      OR candidate#>>'{invoice,status}' IS DISTINCT FROM 'PAID'
      OR candidate#>>'{invoice,currency}' IS DISTINCT FROM 'GBP'
      OR (candidate#>>'{invoice,totalMinor}')::integer IS DISTINCT FROM p.amount_minor
      OR (candidate#>>'{invoice,paidMinor}')::integer IS DISTINCT FROM p.amount_minor
      OR (candidate#>>'{invoice,dueMinor}')::integer IS DISTINCT FROM 0
      OR candidate#>>'{providerPayment,status}' IS DISTINCT FROM 'AUTHORISED'
      OR candidate#>>'{providerPayment,invoiceId}' IS DISTINCT FROM candidate#>>'{invoice,id}'
      OR candidate#>>'{providerPayment,bankId}' IS DISTINCT FROM bank
      OR (candidate#>>'{providerPayment,amountMinor}')::integer IS DISTINCT FROM p.amount_minor
      OR coalesce(strpos(candidate#>>'{providerPayment,reference}',p.gocardless_payment_id),0)=0
    THEN RAISE EXCEPTION 'Candidate state, ownership or provider evidence changed: %',q.id; END IF;
    protected_payment := to_jsonb(p)-ARRAY['accounting_provider','accounting_invoice_id','accounting_invoice_number',
      'accounting_sync_status','accounting_sync_error','accounting_synced_at','xero_invoice_id','xero_invoice_number'];
    protected_request := to_jsonb(q)-ARRAY['preparation_status','resolved_snapshot','payment_status','payment_result',
      'link_status','link_result','state','last_error','updated_at'];
    receipt := jsonb_build_object('mode','owner_approved_existing_xero_records_only',
      'approved_csv_sha256',approved_sha,'provider_read_at',manifest->>'observedAt',
      'company_id',company,'verified_using_connection_id',manifest->>'currentConnectionId',
      'original_connection_id',q.connection_id,'original_request_digest',candidate->>'requestDigest',
      'original_payment_digest',candidate->>'paymentDigest','previous_queue_error',q.last_error,
      'invoice',candidate->'invoice','payment',candidate->'providerPayment','provider_writes',0);
    verified_payment := jsonb_build_object('id',candidate#>>'{providerPayment,id}',
      'payment_recorded',true,'adopted_existing',true);
    UPDATE accounting_request_queue SET preparation_status='done',
      -- Deliberately no POST envelopes: this immutable receipt cannot authorize a future provider write.
      resolved_snapshot=jsonb_build_object('version',1,'preparation',false,'linkage',q.snapshot->'linkage',
        'existingInvoice',q.snapshot->'existingInvoice',
        'invoice',jsonb_build_object('adoptionOnly',true,'existing',q.invoice_result),
        'payment',jsonb_build_object('adoptionOnly',true,'existing',verified_payment),'recovery',receipt),
      payment_status='done',payment_result=verified_payment,link_status='done',
      link_result=jsonb_build_object('linked',true,'paymentId',p.id,'invoiceId',q.invoice_result->>'id',
        'providerPaymentId',candidate#>>'{providerPayment,id}','recovery',receipt),
      state='complete',last_error=NULL,updated_at=now() WHERE id=q.id AND tenant_id=tenant;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed<>1 THEN RAISE EXCEPTION 'Request update count mismatch'; END IF;
    UPDATE gocardless_payments SET accounting_provider='xero',accounting_invoice_id=q.invoice_result->>'id',
      accounting_invoice_number=candidate#>>'{invoice,number}',xero_invoice_id=q.invoice_result->>'id',
      xero_invoice_number=candidate#>>'{invoice,number}',accounting_sync_status='posted',
      accounting_sync_error=NULL,accounting_synced_at=now() WHERE id=p.id AND tenant_id=tenant;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed<>1 THEN RAISE EXCEPTION 'Payment update count mismatch'; END IF;
    IF (SELECT to_jsonb(x)-ARRAY['accounting_provider','accounting_invoice_id','accounting_invoice_number',
        'accounting_sync_status','accounting_sync_error','accounting_synced_at','xero_invoice_id','xero_invoice_number']
        FROM gocardless_payments x WHERE x.id=p.id) IS DISTINCT FROM protected_payment
      OR (SELECT to_jsonb(x)-ARRAY['preparation_status','resolved_snapshot','payment_status','payment_result',
        'link_status','link_result','state','last_error','updated_at']
        FROM accounting_request_queue x WHERE x.id=q.id) IS DISTINCT FROM protected_request
    THEN RAISE EXCEPTION 'Protected collection or purchase evidence changed'; END IF;
    INSERT INTO membership_dd_admin_actions(tenant_id,plan_id,billing_agreement_id,gocardless_payment_id,action,details)
      VALUES(tenant,p.plan_id,(q.snapshot#>>'{linkage,agreementId}')::uuid,p.gocardless_payment_id,'reconcile',receipt);
    touched := touched+1;
  END LOOP;
  INSERT INTO system_settings(tenant_id,setting_key,setting_value,setting_type,description)
    SELECT tenant,'xero_gocardless_bank_account_code','GoCardless-GBP','text',
      'Bank account for individual GoCardless payments in Xero'
    WHERE NOT EXISTS(SELECT FROM system_settings s WHERE s.tenant_id=tenant
      AND s.setting_key='xero_gocardless_bank_account_code');
  INSERT INTO membership_dd_admin_actions(tenant_id,action,details)
    VALUES(tenant,'note',jsonb_build_object('mode','owner_approved_gocardless_bank_mapping',
      'setting_key','xero_gocardless_bank_account_code','previous_value',existing_setting,
      'new_value','GoCardless-GBP','approved_csv_sha256',approved_sha,'provider_writes',0));
  IF touched<>14
    OR (SELECT md5(coalesce(string_agg(md5(to_jsonb(x)::text),'' ORDER BY x.id),'')) FROM gocardless_payments x
      WHERE x.tenant_id=tenant AND x.id::text NOT IN
        (SELECT r->>'paymentId' FROM jsonb_array_elements(manifest->'rows') r)) IS DISTINCT FROM other_payments
    OR (SELECT md5(coalesce(string_agg(md5(to_jsonb(x)::text),'' ORDER BY x.id),'')) FROM accounting_request_queue x
      WHERE x.tenant_id=tenant AND x.id::text NOT IN
        (SELECT r->>'requestId' FROM jsonb_array_elements(manifest->'rows') r)) IS DISTINCT FROM other_requests
    OR (SELECT md5(coalesce(string_agg(md5(to_jsonb(x)::text),'' ORDER BY x.id),'')) FROM system_settings x
      WHERE x.tenant_id=tenant AND x.setting_key<>'xero_gocardless_bank_account_code') IS DISTINCT FROM other_settings
  THEN RAISE EXCEPTION 'Non-candidate data changed'; END IF;
  -- __ROLLBACK_REHEARSAL__
END
$bnms_verified_adoption$;
