// Only HR staff with employees.manage coverage (and the employee themselves) may
// see these fields. Do not add them to the general employee directory or reports.
export const PERSONAL_DATA_COLUMNS = Object.freeze({
  maritalStatus: 'marital_status',
  spouseName: 'spouse_name',
  emergencyContactName: 'emergency_contact_name',
  emergencyContactRelationship: 'emergency_contact_relationship',
  emergencyContactPhone: 'emergency_contact_phone',
  emergencyContactAddress: 'emergency_contact_address',
  addressRegion: 'address_region',
  addressCity: 'address_city',
  addressSubCity: 'address_sub_city',
  addressWoreda: 'address_woreda',
  addressKebele: 'address_kebele',
  addressHouseNumber: 'address_house_number',
  addressDetails: 'address_details',
  pensionNumber: 'pension_number',
  tinNumber: 'tin_number',
  childrenNames: 'children_names',
});
export const PERSONAL_DATA_SELECT = Object.values(PERSONAL_DATA_COLUMNS).map(column => `e.${column}`).join(', ');
export const isPersonalDataField = key => Object.hasOwn(PERSONAL_DATA_COLUMNS, key);
export const toPersonalData = row => Object.fromEntries(Object.entries(PERSONAL_DATA_COLUMNS)
  .map(([key, column]) => [key, row[column] ?? (key === 'childrenNames' ? [] : null)]));

// pg treats JS arrays as PostgreSQL arrays. Serialize explicitly for the JSONB column.
export const personalDataForWrite = fields => Object.hasOwn(fields, 'childrenNames')
  ? { ...fields, childrenNames: JSON.stringify(fields.childrenNames) } : fields;

// Keep already-pending approvals valid when the migration only adds empty columns.
// Non-empty new data remains part of the employees-table concurrency fingerprint.
const fingerprintColumns = [...Object.values(PERSONAL_DATA_COLUMNS), 'probation_days', 'inactive_kind'].map(column => `'${column}'`).join(',');
export const employeeFingerprintRow = `(to_jsonb(t) - ARRAY(
  SELECT key FROM jsonb_each(to_jsonb(t))
  WHERE key IN (${fingerprintColumns})
    AND (value = 'null'::jsonb OR (key = 'children_names' AND value = '[]'::jsonb))
))`;
