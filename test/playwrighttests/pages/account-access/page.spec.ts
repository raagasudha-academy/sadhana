import { test } from '@playwright/test';
import { assertRolePage } from '../../fixtures/rolePage';

test('admin can open Access', ({ page }) => assertRolePage(page, 'admin', 'Access'));
