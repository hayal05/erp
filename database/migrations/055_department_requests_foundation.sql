-- Phase 1: empty, independent internal department-request foundation.
-- Existing employees, grants, payroll, and department rows are not modified.
CREATE TABLE department_request_types (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  department_id bigint NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120 AND lower(btrim(name)) <> 'general request'),
  description text NOT NULL DEFAULT '' CHECK (char_length(description)<=1000),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  updated_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id,department_id)
);
CREATE UNIQUE INDEX department_request_types_name_key ON department_request_types(department_id,lower(btrim(name)));
CREATE INDEX department_request_types_active_idx ON department_request_types(department_id,active,id);

-- Submitted details and identity/department/type names are historical snapshots.
-- A nullable type represents the built-in General request option, so even
-- departments with no configured types can receive requests.
CREATE TABLE department_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requester_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  requester_employee_id bigint REFERENCES employees(id) ON DELETE RESTRICT,
  requester_name text NOT NULL,
  requester_employee_code text,
  requester_department_id bigint REFERENCES departments(id) ON DELETE RESTRICT,
  requester_department_name text,
  requester_department_code text,
  department_id bigint NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  department_name text NOT NULL,
  department_code text NOT NULL,
  request_type_id bigint,
  request_type_version integer CHECK (request_type_version>0),
  request_type_name text NOT NULL,
  subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 200),
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 5000),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  required_by date CHECK (required_by BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','in_progress','completed','rejected','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status_note text NOT NULL DEFAULT '' CHECK (char_length(status_note)<=2000),
  FOREIGN KEY (request_type_id,department_id) REFERENCES department_request_types(id,department_id) ON DELETE RESTRICT,
  CHECK ((request_type_id IS NULL)=(request_type_version IS NULL)),
  CHECK ((requester_employee_id IS NULL)=(requester_employee_code IS NULL)),
  CHECK ((requester_department_id IS NULL)=(requester_department_name IS NULL)
    AND (requester_department_id IS NULL)=(requester_department_code IS NULL)),
  CHECK (status<>'rejected' OR char_length(btrim(status_note))>0)
);
CREATE INDEX department_requests_own_idx ON department_requests(requester_user_id,id DESC);
CREATE INDEX department_requests_inbox_idx ON department_requests(department_id,status,id DESC);
CREATE INDEX department_requests_type_idx ON department_requests(request_type_id);
CREATE INDEX department_requests_source_idx ON department_requests(requester_department_id);

-- Status history is generated in the same transaction. User-facing handling
-- endpoints and audit history presentation belong to subsequent phases.
CREATE TABLE department_request_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id bigint NOT NULL REFERENCES department_requests(id) ON DELETE RESTRICT,
  request_version integer NOT NULL CHECK (request_version>0),
  actor_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  from_status text CHECK (from_status IN ('pending','accepted','in_progress','completed','rejected','cancelled')),
  to_status text NOT NULL CHECK (to_status IN ('pending','accepted','in_progress','completed','rejected','cancelled')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note)<=2000),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id,request_version)
);

CREATE FUNCTION protect_department_request() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  requester users%ROWTYPE;
  employee employees%ROWTYPE;
  origin departments%ROWTYPE;
  destination departments%ROWTYPE;
  request_type department_request_types%ROWTYPE;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT * INTO requester FROM users WHERE id=NEW.requester_user_id FOR SHARE;
    IF NOT FOUND OR NOT requester.is_active THEN
      RAISE EXCEPTION 'Active requester required' USING ERRCODE='23514';
    END IF;
    SELECT * INTO employee FROM employees WHERE user_id=requester.id FOR SHARE;
    IF (requester.role='employee' AND employee.id IS NULL) OR
       (employee.id IS NOT NULL AND employee.status<>'active') THEN
      RAISE EXCEPTION 'Active employee required' USING ERRCODE='23514';
    END IF;
    SELECT * INTO destination FROM departments WHERE id=NEW.department_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Receiving department not found' USING ERRCODE='23514'; END IF;
    NEW.requester_employee_id:=employee.id;
    NEW.requester_name:=requester.full_name;
    NEW.requester_employee_code:=employee.employee_code;
    SELECT * INTO origin FROM departments WHERE id=employee.department_id FOR SHARE;
    NEW.requester_department_id:=origin.id;
    NEW.requester_department_name:=origin.name;
    NEW.requester_department_code:=origin.code;
    NEW.department_name:=destination.name;
    NEW.department_code:=destination.code;
    IF NEW.request_type_id IS NULL THEN
      NEW.request_type_name:='General request'; NEW.request_type_version:=NULL;
    ELSE
      SELECT * INTO request_type FROM department_request_types WHERE id=NEW.request_type_id FOR SHARE;
      IF NOT FOUND OR NOT request_type.active OR request_type.department_id<>NEW.department_id
        OR NEW.request_type_version IS DISTINCT FROM request_type.version THEN
        RAISE EXCEPTION 'Request type is inactive, changed, or belongs to another department' USING ERRCODE='23514';
      END IF;
      NEW.request_type_name:=request_type.name;
    END IF;
    IF NEW.status<>'pending' OR NEW.version<>1 THEN
      RAISE EXCEPTION 'New requests must start pending' USING ERRCODE='23514';
    END IF;
    NEW.updated_by_user_id:=requester.id;
    NEW.created_at:=now(); NEW.updated_at:=NEW.created_at; NEW.status_note:='';
    RETURN NEW;
  END IF;

  IF ROW(NEW.id,NEW.requester_user_id,NEW.requester_employee_id,NEW.requester_name,
    NEW.requester_employee_code,NEW.requester_department_id,NEW.requester_department_name,NEW.requester_department_code,
    NEW.department_id,NEW.department_name,NEW.department_code,NEW.request_type_id,NEW.request_type_version,
    NEW.request_type_name,NEW.subject,NEW.description,NEW.priority,NEW.required_by,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.requester_user_id,OLD.requester_employee_id,OLD.requester_name,
    OLD.requester_employee_code,OLD.requester_department_id,OLD.requester_department_name,OLD.requester_department_code,
    OLD.department_id,OLD.department_name,OLD.department_code,OLD.request_type_id,OLD.request_type_version,
    OLD.request_type_name,OLD.subject,OLD.description,OLD.priority,OLD.required_by,OLD.created_at) THEN
    RAISE EXCEPTION 'Submitted request details cannot be changed' USING ERRCODE='23514';
  END IF;
  IF NEW.version<>OLD.version+1 OR NOT (
    (OLD.status='pending' AND NEW.status IN ('accepted','rejected','cancelled')) OR
    (OLD.status='accepted' AND NEW.status='in_progress') OR
    (OLD.status='in_progress' AND NEW.status='completed')
  ) THEN RAISE EXCEPTION 'Invalid request status transition or version' USING ERRCODE='23514'; END IF;
  IF (NEW.status='cancelled')<>(NEW.updated_by_user_id=OLD.requester_user_id) THEN
    RAISE EXCEPTION 'Only the requester can cancel a pending request; a separate officer handles it' USING ERRCODE='23514';
  END IF;
  NEW.updated_at:=now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER department_requests_guard BEFORE INSERT OR UPDATE ON department_requests
  FOR EACH ROW EXECUTE FUNCTION protect_department_request();

CREATE FUNCTION log_department_request_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO department_request_events(request_id,request_version,actor_user_id,from_status,to_status,note,occurred_at)
    VALUES(NEW.id,NEW.version,NEW.updated_by_user_id,CASE WHEN TG_OP='UPDATE' THEN OLD.status ELSE NULL END,
      NEW.status,NEW.status_note,NEW.updated_at);
  RETURN NEW;
END;
$$;
CREATE TRIGGER department_requests_history AFTER INSERT OR UPDATE ON department_requests
  FOR EACH ROW EXECUTE FUNCTION log_department_request_status();
CREATE TRIGGER department_request_events_immutable BEFORE UPDATE OR DELETE ON department_request_events
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
