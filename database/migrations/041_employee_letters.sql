-- Employee letters are independent documents, not instructions to change HR records.
CREATE TABLE letter_settings (
  id integer PRIMARY KEY CHECK(id=1),
  company_name text NOT NULL DEFAULT '',
  letterhead text NOT NULL DEFAULT '',
  signatory_name text NOT NULL DEFAULT '',
  signatory_title text NOT NULL DEFAULT '',
  reference_prefix text NOT NULL DEFAULT 'HR' CHECK(reference_prefix ~ '^[A-Z0-9-]{1,16}$'),
  version integer NOT NULL DEFAULT 1 CHECK(version>0)
);
INSERT INTO letter_settings(id) VALUES(1);

CREATE TABLE letter_templates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK(kind IN ('promotion','demotion','lateral_transfer','termination','suspension','resignation','employment_confirmation','training_nomination','experience_certificate','custom')),
  name text NOT NULL CHECK(btrim(name)<>''),
  subject text NOT NULL CHECK(btrim(subject)<>''),
  body text NOT NULL CHECK(btrim(body)<>''),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  updated_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX letter_template_name_unique ON letter_templates(lower(name));
INSERT INTO letter_templates(kind,name,subject,body) VALUES
 ('promotion','Promotion','Promotion notice','Dear {{employee_name}},' || E'\n\n' || 'This letter confirms the promotion recorded on {{event_date}} from {{previous_position}} ({{previous_department}}, {{previous_grade}}) to {{new_position}} ({{new_department}}, {{new_grade}}).' || E'\n\n' || 'Please contact Human Resources regarding the approved assignment and any applicable employment arrangements.'),
 ('demotion','Demotion','Demotion notice','Dear {{employee_name}},' || E'\n\n' || 'This letter confirms the demotion recorded on {{event_date}} from {{previous_position}} ({{previous_department}}, {{previous_grade}}) to {{new_position}} ({{new_department}}, {{new_grade}}).' || E'\n\n' || 'Please contact Human Resources regarding the approved assignment and related arrangements.'),
 ('lateral_transfer','Lateral transfer','Lateral transfer notice','Dear {{employee_name}},' || E'\n\n' || 'This letter confirms the lateral transfer recorded on {{event_date}} from {{previous_position}} in {{previous_department}} to {{new_position}} in {{new_department}}.' || E'\n\n' || 'Please coordinate with Human Resources regarding the transition.'),
 ('termination','Termination','Termination notice','Dear {{employee_name}},' || E'\n\n' || 'This letter refers to the termination recorded on {{event_date}} in your employee record.' || E'\n\n' || 'Please contact Human Resources regarding the approved decision and the applicable arrangements.'),
 ('suspension','Suspension','Suspension notice','Dear {{employee_name}},' || E'\n\n' || 'This letter refers to the suspension recorded on {{event_date}} in your employee record.' || E'\n\n' || 'Please contact Human Resources for the applicable details and arrangements.'),
 ('resignation','Resignation acknowledgement','Acknowledgement of resignation','Dear {{employee_name}},' || E'\n\n' || 'This letter acknowledges the resignation recorded on {{event_date}} in your employee record.' || E'\n\n' || 'Please coordinate any remaining administrative arrangements with Human Resources.'),
 ('employment_confirmation','Employment confirmation','Employment confirmation','To whom it may concern,' || E'\n\n' || 'This is to confirm that {{employee_name}} (employee ID {{employee_code}}) is recorded as {{employment_status}} with {{company_name}}. Their recorded start date is {{employment_start}}, and their recorded assignment is {{position}} in {{department}}.'),
 ('training_nomination','Training nomination','Training nomination','Dear {{employee_name}},' || E'\n\n' || 'You have been recorded as a participant for {{training_title}} with {{training_provider}}, scheduled from {{training_start}} to {{training_end}}. Training type: {{training_type}}.' || E'\n\n' || 'Please coordinate the training arrangements with Human Resources.'),
 ('experience_certificate','Experience certificate','Experience certificate','To whom it may concern,' || E'\n\n' || 'This is to certify that {{employee_name}} (employee ID {{employee_code}}) has an employee record with {{company_name}} with a recorded start date of {{employment_start}}. The recorded assignment is {{position}} in {{department}} and the recorded employment status is {{employment_status}}.'),
 ('custom','Custom letter','Employee letter','Dear {{employee_name}},' || E'\n\n' || 'Please contact Human Resources regarding this correspondence.');

CREATE TABLE employee_letters (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id bigint NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  template_id bigint NOT NULL REFERENCES letter_templates(id) ON DELETE RESTRICT,
  template_version integer NOT NULL CHECK(template_version>0),
  kind text NOT NULL CHECK(kind IN ('promotion','demotion','lateral_transfer','termination','suspension','resignation','employment_confirmation','training_nomination','experience_certificate','custom')),
  source_id bigint,
  source_label text NOT NULL DEFAULT '',
  source_fingerprint text NOT NULL,
  employee_name text NOT NULL,
  employee_code text NOT NULL,
  company_name text NOT NULL,
  letterhead text NOT NULL DEFAULT '',
  reference_prefix text NOT NULL CHECK(reference_prefix ~ '^[A-Z0-9-]{1,16}$'),
  subject text NOT NULL CHECK(btrim(subject)<>''),
  body text NOT NULL CHECK(btrim(body)<>''),
  signatory_name text NOT NULL DEFAULT '',
  signatory_title text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending','issued')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT,
  submitted_at timestamptz,
  issued_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT,
  issued_at timestamptz,
  issued_on date,
  reference text UNIQUE,
  return_note text NOT NULL DEFAULT '',
  CHECK((kind IN ('promotion','demotion','lateral_transfer','termination','suspension','resignation','training_nomination'))=(source_id IS NOT NULL)),
  CHECK((status='draft')=(submitted_by_user_id IS NULL AND submitted_at IS NULL)),
  CHECK((submitted_by_user_id IS NULL)=(submitted_at IS NULL)),
  CHECK((status='issued')=(reference IS NOT NULL AND issued_at IS NOT NULL AND issued_on IS NOT NULL AND issued_by_user_id IS NOT NULL)),
  CHECK(status='issued' OR (reference IS NULL AND issued_at IS NULL AND issued_on IS NULL AND issued_by_user_id IS NULL))
);
CREATE INDEX employee_letters_employee_idx ON employee_letters(employee_id,id DESC);
CREATE INDEX employee_letters_status_idx ON employee_letters(status,id DESC);

-- The approved document is an immutable snapshot. A later template or employee
-- edit can never silently change the contents or reference of an issued letter.
CREATE FUNCTION protect_issued_letter() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR OLD.status='issued' THEN
  RAISE EXCEPTION 'Letter history cannot be deleted or issued letters modified';
 END IF;
 IF ROW(NEW.id,NEW.employee_id,NEW.template_id,NEW.template_version,NEW.kind,NEW.source_id,NEW.source_label,NEW.source_fingerprint,NEW.employee_name,NEW.employee_code,NEW.company_name,NEW.letterhead,NEW.reference_prefix,NEW.created_by_user_id,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.employee_id,OLD.template_id,OLD.template_version,OLD.kind,OLD.source_id,OLD.source_label,OLD.source_fingerprint,OLD.employee_name,OLD.employee_code,OLD.company_name,OLD.letterhead,OLD.reference_prefix,OLD.created_by_user_id,OLD.created_at) THEN
  RAISE EXCEPTION 'Letter identity and source snapshot cannot be changed';
 END IF;
 IF (OLD.status='draft' AND NEW.status='issued') OR
    (OLD.status='pending' AND ROW(NEW.subject,NEW.body,NEW.signatory_name,NEW.signatory_title) IS DISTINCT FROM ROW(OLD.subject,OLD.body,OLD.signatory_name,OLD.signatory_title)) THEN
  RAISE EXCEPTION 'Only a submitted letter can be issued, without changing its text';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER employee_letters_protect BEFORE UPDATE OR DELETE ON employee_letters
 FOR EACH ROW EXECUTE FUNCTION protect_issued_letter();
