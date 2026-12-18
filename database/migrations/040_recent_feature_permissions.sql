-- Existing custom roles retain their previous feature access. The new activities
-- are explicit selections, not dependencies of broader edit permissions, so
-- administrators can subsequently remove them independently.
UPDATE custom_access_roles r
SET activities=ARRAY(SELECT DISTINCT a FROM unnest(r.activities ||
  CASE WHEN 'employees.manage'=ANY(r.activities) THEN ARRAY['employees.status.manage','employees.progress.read','employees.progress.manage'] ELSE ARRAY[]::text[] END ||
  CASE WHEN 'leave.manage'=ANY(r.activities) THEN ARRAY['leave.types.manage'] ELSE ARRAY[]::text[] END) a ORDER BY a),
    permissions=ARRAY(SELECT DISTINCT p FROM unnest(r.permissions ||
  CASE WHEN 'employees.manage'=ANY(r.activities) THEN ARRAY['employees.status.manage','employees.progress.read','employees.progress.manage'] ELSE ARRAY[]::text[] END ||
  CASE WHEN 'leave.manage'=ANY(r.activities) THEN ARRAY['leave.types.manage'] ELSE ARRAY[]::text[] END) p ORDER BY p),
    version=version+1,updated_at=now()
WHERE 'employees.manage'=ANY(r.activities) OR 'leave.manage'=ANY(r.activities);

-- Approval execution validates the stored permission against the operation's
-- current policy. Keep previously queued requests reviewable.
ALTER TABLE change_requests DISABLE TRIGGER change_requests_immutable;
UPDATE change_requests SET permission=CASE
  WHEN path ~ '^/api/employees/[0-9]+/progress$' THEN 'employees.progress.manage'
  WHEN path ~ '^/api/employees/[0-9]+/(activate|deactivate|suspend|terminate|resign)$' THEN 'employees.status.manage'
  WHEN path ~ '^/api/leave-admin/types(/[0-9]+)?$' THEN 'leave.types.manage'
  ELSE permission END
WHERE status='pending' AND (
 (permission='employees.manage' AND path ~ '^/api/employees/[0-9]+/(progress|activate|deactivate|suspend|terminate|resign)$') OR
 (permission='leave.manage' AND path ~ '^/api/leave-admin/types(/[0-9]+)?$')
);
ALTER TABLE change_requests ENABLE TRIGGER change_requests_immutable;
