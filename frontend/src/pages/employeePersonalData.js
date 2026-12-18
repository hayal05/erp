// Shared field definitions for the form and the two individual profile views.
export const MARITAL_STATUS_OPTIONS = [
  { value: 'single', label: 'Single' }, { value: 'married', label: 'Married' },
  { value: 'divorced', label: 'Divorced' }, { value: 'widowed', label: 'Widowed' },
];
export const PERSONAL_DATA_FIELDS = [
  ['maritalStatus', 20],
  ['spouseName', 120],
  ['emergencyContactName', 120],
  ['emergencyContactRelationship', 100],
  ['emergencyContactPhone', 30],
  ['emergencyContactAddress', 500],
  ['addressRegion', 100],
  ['addressCity', 100],
  ['addressSubCity', 100],
  ['addressWoreda', 50],
  ['addressKebele', 50],
  ['addressHouseNumber', 50],
  ['addressDetails', 500],
  ['pensionNumber', 50],
  ['tinNumber', 50],
];
export const personalDataForm = (employee = {}) => ({
  ...Object.fromEntries(PERSONAL_DATA_FIELDS.map(([key]) => [key, employee[key] ?? ''])),
  childrenNames: [...(employee.childrenNames ?? [])],
});
export const cleanChildrenNames = names => (names ?? []).map(name => name.trim()).filter(Boolean);

export function personalDataGroups(p) {
  return [
    ['Family information', [
      ['Marital status', MARITAL_STATUS_OPTIONS.find(option => option.value === p.maritalStatus)?.label],
      ['Spouse full name', p.spouseName],
      ['Children', p.childrenNames?.length ? p.childrenNames : null],
    ]],
    ['Emergency contact', [
      ['Full name', p.emergencyContactName], ['Relationship', p.emergencyContactRelationship],
      ['Phone', p.emergencyContactPhone], ['Address', p.emergencyContactAddress],
    ]],
    ['Residential address', [
      ['Region', p.addressRegion], ['City / Town', p.addressCity], ['Sub-city / Zone', p.addressSubCity],
      ['Woreda', p.addressWoreda], ['Kebele', p.addressKebele], ['House number', p.addressHouseNumber],
      ['Additional details', p.addressDetails],
    ]],
    ['Government identification', [['Pension number', p.pensionNumber], ['TIN', p.tinNumber]]],
  ];
}
