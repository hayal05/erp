-- Participant-visible communications and a per-user read cursor. Status
-- events retain their original immutable table and are mirrored as activity.
CREATE TABLE department_request_activity (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id bigint NOT NULL REFERENCES department_requests(id) ON DELETE RESTRICT,
  actor_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('status','comment','attachment')),
  event_id bigint UNIQUE REFERENCES department_request_events(id) ON DELETE RESTRICT,
  comment text,
  file_name text,
  mime_type text,
  byte_size integer,
  storage_id text UNIQUE,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id,id),
  CHECK (
    (kind='status' AND event_id IS NOT NULL AND comment IS NULL AND file_name IS NULL AND mime_type IS NULL AND byte_size IS NULL AND storage_id IS NULL)
    OR (kind='comment' AND event_id IS NULL AND comment IS NOT NULL AND char_length(btrim(comment)) BETWEEN 1 AND 2000 AND file_name IS NULL AND mime_type IS NULL AND byte_size IS NULL AND storage_id IS NULL)
    OR (kind='attachment' AND event_id IS NULL AND comment IS NULL AND file_name IS NOT NULL AND char_length(file_name) BETWEEN 1 AND 180 AND mime_type IS NOT NULL AND byte_size IS NOT NULL AND byte_size BETWEEN 1 AND 5242880 AND storage_id IS NOT NULL)
  )
);
CREATE INDEX department_request_activity_lookup ON department_request_activity(request_id,id DESC);
CREATE TABLE department_request_reads (
  request_id bigint NOT NULL,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_activity_id bigint NOT NULL,
  PRIMARY KEY (request_id,user_id),
  FOREIGN KEY (request_id,last_activity_id) REFERENCES department_request_activity(request_id,id) ON DELETE RESTRICT
);
CREATE INDEX department_request_reads_user_idx ON department_request_reads(user_id,request_id);

-- Backfill past status events. No requests or historic notes are modified.
INSERT INTO department_request_activity(request_id,actor_user_id,kind,event_id,occurred_at)
  SELECT request_id,actor_user_id,'status',id,occurred_at FROM department_request_events ORDER BY id;
CREATE FUNCTION mirror_department_request_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO department_request_activity(request_id,actor_user_id,kind,event_id,occurred_at)
    VALUES(NEW.request_id,NEW.actor_user_id,'status',NEW.id,NEW.occurred_at);
  RETURN NEW;
END;
$$;
CREATE TRIGGER department_request_event_activity AFTER INSERT ON department_request_events
  FOR EACH ROW EXECUTE FUNCTION mirror_department_request_event();

-- Serialize with status transitions: terminal requests keep their existing
-- communications, but cannot acquire new comments or documents.
CREATE FUNCTION guard_department_request_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE request_status text;
BEGIN
  IF NEW.kind<>'status' THEN
    SELECT status INTO request_status FROM department_requests WHERE id=NEW.request_id FOR UPDATE;
    IF request_status IS NULL OR request_status NOT IN ('pending','accepted','in_progress') THEN
      RAISE EXCEPTION 'Request is closed' USING ERRCODE='23514';
    END IF;
    NEW.occurred_at:=now();
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER department_request_activity_guard BEFORE INSERT ON department_request_activity
  FOR EACH ROW EXECUTE FUNCTION guard_department_request_activity();
CREATE TRIGGER department_request_activity_immutable BEFORE UPDATE OR DELETE ON department_request_activity
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
