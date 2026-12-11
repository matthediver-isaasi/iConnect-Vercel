-- Manual speaker certificate email delivery audit ledger for /eventregistrationreport.
-- Mirrors attendee_cpd_certificate_delivery: immutable claim provenance, narrow
-- service_role column grants for outcome finalization, and atomic idempotent claiming.

CREATE TABLE IF NOT EXISTS public.speaker_certificate_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE RESTRICT,
  recognition_id uuid NOT NULL REFERENCES public.speaker_recognition(id) ON DELETE CASCADE,
  purpose text NOT NULL DEFAULT 'speaker' CHECK (purpose IN ('speaker', 'test')),
  request_id uuid NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  actor text NOT NULL,
  recipient text NOT NULL,
  provenance jsonb NOT NULL CHECK (jsonb_typeof(provenance) = 'object'),
  deliberate_resend boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'failed', 'unknown')),
  provider_message_id text,
  error text,
  rendered_email jsonb CHECK (rendered_email IS NULL OR jsonb_typeof(rendered_email) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, request_id)
);

CREATE INDEX IF NOT EXISTS speaker_certificate_delivery_recognition
  ON public.speaker_certificate_delivery (tenant_id, recognition_id, purpose, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS speaker_certificate_delivery_unresolved
  ON public.speaker_certificate_delivery (tenant_id, recognition_id, purpose)
  WHERE status IN ('pending', 'unknown');

ALTER TABLE public.speaker_certificate_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.speaker_certificate_delivery FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.speaker_certificate_delivery TO service_role;
GRANT UPDATE (status, provider_message_id, error, rendered_email, updated_at)
  ON public.speaker_certificate_delivery TO service_role;

CREATE OR REPLACE FUNCTION public.claim_speaker_certificate_delivery(
  p_tenant_id uuid,
  p_recognition_id uuid,
  p_request_id uuid,
  p_fingerprint text,
  p_actor text,
  p_recipient text,
  p_provenance jsonb,
  p_purpose text DEFAULT 'speaker',
  p_deliberate_resend boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  previous public.speaker_certificate_delivery%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required';
  END IF;
  IF p_tenant_id IS NULL OR p_recognition_id IS NULL OR p_request_id IS NULL
    OR p_purpose IS NULL OR p_purpose NOT IN ('speaker', 'test')
    OR p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$'
    OR COALESCE(btrim(p_actor), '') = '' OR COALESCE(btrim(p_recipient), '') = ''
    OR p_provenance IS NULL OR jsonb_typeof(p_provenance) <> 'object' THEN
    RAISE EXCEPTION 'invalid speaker certificate delivery claim';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant_id::text || ':speaker-cert-request:' || p_request_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant_id::text || ':speaker-cert-recognition:' || p_purpose || ':' || p_recognition_id::text, 0));

  SELECT * INTO previous
  FROM public.speaker_certificate_delivery
  WHERE tenant_id = p_tenant_id AND request_id = p_request_id;
  IF FOUND THEN
    IF previous.recognition_id <> p_recognition_id
      OR previous.purpose <> p_purpose
      OR previous.fingerprint <> p_fingerprint
      OR previous.recipient <> p_recipient THEN
      RETURN jsonb_build_object('claimed', false, 'reason', 'request_conflict');
    END IF;
    RETURN jsonb_build_object('claimed', false, 'reason', 'retry', 'delivery', to_jsonb(previous));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.speaker_recognition r
    WHERE r.id = p_recognition_id
      AND r.tenant_id = p_tenant_id
      AND r.status = 'active'
      AND r.certificate_status = 'issued'
  ) THEN
    RAISE EXCEPTION 'active issued speaker certificate required';
  END IF;

  SELECT * INTO previous
  FROM public.speaker_certificate_delivery
  WHERE tenant_id = p_tenant_id
    AND recognition_id = p_recognition_id
    AND purpose = p_purpose
    AND status IN ('pending', 'unknown')
  ORDER BY created_at DESC, id DESC
  LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'unresolved', 'delivery', to_jsonb(previous));
  END IF;

  IF p_purpose = 'speaker' THEN
    SELECT * INTO previous
    FROM public.speaker_certificate_delivery
    WHERE tenant_id = p_tenant_id
      AND recognition_id = p_recognition_id
      AND purpose = 'speaker'
      AND status = 'accepted'
    ORDER BY created_at DESC, id DESC
    LIMIT 1;
    IF FOUND AND NOT COALESCE(p_deliberate_resend, false) THEN
      RETURN jsonb_build_object('claimed', false, 'reason', 'resend_required', 'delivery', to_jsonb(previous));
    END IF;
  END IF;

  INSERT INTO public.speaker_certificate_delivery (
    tenant_id, recognition_id, purpose, request_id, fingerprint,
    actor, recipient, provenance, deliberate_resend
  ) VALUES (
    p_tenant_id, p_recognition_id, p_purpose, p_request_id, p_fingerprint,
    p_actor, p_recipient, p_provenance, COALESCE(p_deliberate_resend, false)
  )
  RETURNING * INTO previous;

  RETURN jsonb_build_object('claimed', true, 'delivery', to_jsonb(previous));
END $$;

REVOKE ALL ON FUNCTION public.claim_speaker_certificate_delivery(uuid, uuid, uuid, text, text, text, jsonb, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_speaker_certificate_delivery(uuid, uuid, uuid, text, text, text, jsonb, text, boolean)
  TO service_role;
