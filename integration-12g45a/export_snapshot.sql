\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='60s';
SELECT jsonb_build_object('version', c.version, 'active', c.active, 'source_sha256', c.source_sha256, 'graph', c.graph, 'mapping', (SELECT jsonb_agg(to_jsonb(m) ORDER BY candidate_code) FROM lookit_calibrated_12g12.destination_mapping m), 'hold', (SELECT jsonb_agg(jsonb_build_object('legacy_id',h.legacy_id,'legacy_code',h.legacy_code)) FROM lookit_calibrated_12g12.legacy_hold h), 'identity_mismatches', (SELECT count(*) FROM lookit_calibrated_12g12.destination_mapping m LEFT JOIN public.location l ON l.locationid=m.legacy_id WHERE m.legacy_id IS NOT NULL AND (l.locationid IS NULL OR l.code IS DISTINCT FROM m.legacy_code))) FROM lookit_calibrated_12g12.candidate c;
COMMIT;
