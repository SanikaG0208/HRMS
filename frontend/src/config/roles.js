// Central role display mapping.
// Internal role keys (stored in DB and used in all logic) are NEVER changed.
// Only the labels shown to users change here.

export const ROLE_LABELS = {
  admin:           'Admin',
  sub_admin:       'Manager',
  manager:         'TL',
  employee:        'Employee',
  desktop_support: 'Desktop Support',
  hr:              'HR',
  housekeeper:     'Housekeeper',
  hr_executive_admin: 'HR Executive Admin',
};

/** Returns the display label for a role key. Falls back to the raw key. */
export const getRoleLabel = (role) => ROLE_LABELS[role] ?? role ?? '';

/**
 * HR Executive Admin signs in with the effective role 'manager' (so every TL screen and
 * permission works for them) and carries the real role in `roleKey`. This is the label to show
 * wherever the TL label would otherwise appear.
 */
export const TL_LABEL = (user) => (user?.roleKey === 'hr_executive_admin' ? 'HR Executive Admin' : 'TL');

/** All selectable roles for dropdowns (shown to admins). */
export const ROLE_OPTIONS = [
  { value: 'employee',         label: 'Employee' },
  { value: 'manager',          label: 'TL' },
  { value: 'sub_admin',        label: 'Manager' },
  { value: 'admin',            label: 'Admin' },
  { value: 'hr',                label: 'HR' },
  { value: 'desktop_support',  label: 'Desktop Support' },
  { value: 'housekeeper',      label: 'Housekeeper' },
  { value: 'hr_executive_admin', label: 'HR Executive Admin' },
];
