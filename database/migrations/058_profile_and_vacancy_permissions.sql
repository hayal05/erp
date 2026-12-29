-- Preserve the capabilities of existing custom roles. Photo changes become an
-- independently removable selection; reviewing applications implies read access.
UPDATE custom_access_roles r
SET activities=ARRAY(SELECT DISTINCT a FROM unnest(r.activities ||
 CASE WHEN 'employees.manage'=ANY(r.activities) THEN ARRAY['employees.photos.manage'] ELSE ARRAY[]::text[] END) a ORDER BY a),
 permissions=ARRAY(SELECT DISTINCT p FROM unnest(r.permissions ||
 CASE WHEN 'employees.manage'=ANY(r.activities) THEN ARRAY['employees.photos.manage'] ELSE ARRAY[]::text[] END ||
 CASE WHEN 'vacancies.review'=ANY(r.activities) THEN ARRAY['vacancies.applications.read'] ELSE ARRAY[]::text[] END) p ORDER BY p),
 version=version+1,updated_at=now()
WHERE 'employees.manage'=ANY(r.activities) OR 'vacancies.review'=ANY(r.activities);

-- Pending photo uploads must use the same permission as the current policy.
ALTER TABLE change_requests DISABLE TRIGGER change_requests_immutable;
UPDATE change_requests SET permission='employees.photos.manage'
WHERE status='pending' AND permission='employees.manage' AND method='PUT'
 AND path ~ '^/api/employees/[0-9]+/photo$';
ALTER TABLE change_requests ENABLE TRIGGER change_requests_immutable;
