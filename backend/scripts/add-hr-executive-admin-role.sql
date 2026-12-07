-- HR Executive Admin role + housekeeping reorganisation. Run once in the Supabase SQL editor.
-- Everything runs in one transaction: if any step fails, nothing is changed.
BEGIN;

-- 1. Allow the new role (keeps every role already in use).
ALTER TABLE employees DROP CONSTRAINT IF EXISTS employees_role_check;
ALTER TABLE employees ADD CONSTRAINT employees_role_check CHECK (role IN (
  'admin', 'sub_admin', 'manager', 'employee', 'desktop_support',
  'finance', 'hr', 'housekeeper', 'hr_executive_admin'
));

-- 2. Divya Navatkke (B2B260435) becomes HR Executive Admin = TL of Housekeeping.
UPDATE employees SET role = 'hr_executive_admin', updated_at = now()
WHERE employee_id = 'B2B260435';

-- 3. The 5 housekeepers report to Divya instead of Swekcha.
UPDATE employees SET reporting_manager = 'Divya Navatkke', updated_at = now()
WHERE role = 'housekeeper' AND reporting_manager = 'Swekcha Tiwari';

-- 4. Ravi Makwana (TL, B2B260714) reports to Shubham Gaikwad (B2B260101).
UPDATE employees SET reporting_manager = 'Shubham Gaikwad', updated_at = now()
WHERE employee_id = 'B2B260714';

-- 5. Swekcha Tiwari (B2B260710) has left: deactivate her account.
UPDATE employees SET is_active = false, marked_left_at = now(), updated_at = now()
WHERE employee_id = 'B2B260710';

-- Check: expect Divya = hr_executive_admin, 5 housekeepers -> Divya Navatkke,
-- Ravi -> Shubham Gaikwad, Swekcha inactive.
SELECT employee_id, first_name, last_name, role, is_active, reporting_manager
FROM employees
WHERE employee_id IN ('B2B260435','B2B260714','B2B260710')
   OR role = 'housekeeper'
ORDER BY role, employee_id;

COMMIT;
