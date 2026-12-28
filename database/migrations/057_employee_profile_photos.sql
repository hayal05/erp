-- One bounded, private portrait per employee. Keeping it separate from the
-- employee row avoids loading image bytes or invalidating ordinary HR approvals.
CREATE TABLE employee_profile_photos (
 employee_id bigint PRIMARY KEY REFERENCES employees(id) ON DELETE RESTRICT,
 content bytea NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 204800),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 updated_by bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 updated_at timestamptz NOT NULL DEFAULT now()
);
