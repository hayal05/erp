-- Optional HR-managed personal records. Existing employee rows need no backfill.
ALTER TABLE employees
  ADD COLUMN marital_status varchar(20),
  ADD COLUMN spouse_name varchar(120),
  ADD COLUMN emergency_contact_name varchar(120),
  ADD COLUMN emergency_contact_relationship varchar(100),
  ADD COLUMN emergency_contact_phone varchar(30),
  ADD COLUMN emergency_contact_address varchar(500),
  ADD COLUMN address_region varchar(100),
  ADD COLUMN address_city varchar(100),
  ADD COLUMN address_sub_city varchar(100),
  ADD COLUMN address_woreda varchar(50),
  ADD COLUMN address_kebele varchar(50),
  ADD COLUMN address_house_number varchar(50),
  ADD COLUMN address_details varchar(500),
  ADD COLUMN pension_number varchar(50),
  ADD COLUMN tin_number varchar(50),
  ADD COLUMN children_names jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT employees_marital_status_valid CHECK (marital_status IN ('single', 'married', 'divorced', 'widowed')),
  ADD CONSTRAINT employees_children_names_array CHECK (
    jsonb_typeof(children_names) = 'array'
    AND NOT jsonb_path_exists(children_names, '$[*] ? (@.type() != "string")')
  );
