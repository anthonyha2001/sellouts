/* ============================================================
   Per-user permissions (PLAN §10c). Each role is a starting template;
   the admin can add or remove single permissions for one user (Users
   page). Admins always have every permission.
   The database decides for real: public.has_perm() in
   supabase/migrations/014_user_permissions.sql, seeded with exactly
   the PERMISSIONS list below (scripts/tests check they match).
   ============================================================ */
// [key, group, label, roles that have it by default]
const PERMISSIONS = [
  ['sellouts.view',      'Sell-outs',     'See sell-outs, download and export',                 ['accountant']],
  ['sellouts.edit',      'Sell-outs',     'Add, edit, duplicate, turn on / off',                []],
  ['sellouts.activate',  'Sell-outs',     'Turn on / off',                                      ['accountant']],
  ['sellouts.online',    'Sell-outs',     'Online promotion page (online-only sell-out items); told when one starts', ['delivery', 'accountant']],
  ['sellouts.price',     'Sell-outs',     'Set new prices',                                     []],
  ['sellouts.archive',   'Sell-outs',     'Archive / unarchive',                                ['accountant']],
  ['sellouts.delete',    'Sell-outs',     'Delete',                                             []],
  ['creditnotes.view',   'Credit notes',  'See credit notes',                                   []],
  ['creditnotes.edit',   'Credit notes',  'Add, edit, change status, delete',                   []],
  ['promotions.view',    'Promotions',    'See promotions, export, download files',             ['accountant']],
  ['promotions.edit',    'Promotions',    'Create promotions, edit rows, import, catalog',      []],
  ['promotions.audit',   'Promotions',    'Set Type and Note in Audit',                         []],
  ['promotions.archive', 'Promotions',    'Archive / unarchive',                                []],
  ['promotions.delete',  'Promotions',    'Delete promotions',                                  []],
  ['vendors.manage',     'Vendors',       'See and manage vendors and orders',                  []],
  ['vendors.receive',    'Vendors',       'Receiving: see the deliveries and mark orders received', []],
  ['rentals.map',        'Rentals',       'See the store map: who rents each spot and until when (no amounts)', ['floor_manager']],
  ['rentals.view',       'Rentals',       'See the store map and contracts',                    []],
  ['rentals.contracts',  'Rentals',       'Add and change contracts, billing, sales',           []],
  ['rentals.layout',     'Rentals',       'Edit the map layout',                                []],
  ['rentals.spotcheck',  'Rentals',       'Check rented spots on the floor',                    ['floor_manager']],
  ['delivery.orders',    'Delivery',      "Add and edit today's orders",                        ['delivery']],
  ['delivery.settle',    'Delivery',      'Driver payments (mark paid)',                        ['delivery', 'accountant']],
  ['delivery.customers', 'Delivery',      'Customers',                                          ['delivery']],
  ['delivery.reports',   'Delivery',      'Reports',                                            []],
  ['delivery.manage',    'Delivery',      'Drivers, settings, edit or delete any order, backup', []],
  ['cash.view',          'Cash',          'See cash differences and summaries',                 ['accountant']],
  ['cash.enter',         'Cash',          'Enter and edit differences',                         ['accountant']],
  ['cash.lock',          'Cash',          'Lock a month',                                       ['accountant']],
  ['cash.unlock',        'Cash',          'Unlock a month',                                     []],
  ['cash.cashiers',      'Cash',          'Cashiers, PINs and warning levels',                  ['accountant']],
  ['payments.appointments', 'Payments',   "Supplier payment appointments: book, move, mark paid / didn't come", ['accountant']],
  ['floorcheck.do',      'Floor check',   'Do the floor check (own checks)',                    ['floor_manager']],
  ['floorcheck.manage',  'Floor check',   'All results, repeat problems, resolve, reopen',      []],
  ['labels.scan',        'Labels',        'Scan items for labels',                              ['shelf']],
  ['labels.print',       'Labels',        'Print labels (export to Excel)',                     ['accountant']],
  ['activity.view',      'Activity log',  'See the activity log',                               []],
  ['tools.convert',      'Tools',         'PDF / photo to Excel',                               []],
  ['promoladies.manage', 'Promo ladies',  'See and manage promo ladies',                        ['floor_manager']],
  ['schedule.manage',    'Staff schedule', 'Make the weekly schedule; staff list and PINs',       ['hr']],
  ['schedule.edit',      'Staff schedule', 'Edit the schedule (drafts and published weeks); HR is told about changes', []],
  ['cashcount.count',    'Cash count',    "Count a cashier's drawer (bills, cards) and have the cashier sign", []],
  ['cashcount.reconcile', 'Cash count',   'Enter the system figures, card found / not found, reconcile', []],
  ['cashcount.view',     'Cash count',    'See the cash count grid (differences)',               []],
  ['staff.manage',       'Staff',         'Staff list: every employee, job, phone, salary; create their app login', []],
  ['expiry.manage',      'Expiries',      'Enter expiries, give them to shelf workers, see them all', ['floor_manager']],
  ['expiry.work',        'Expiries',      'See the expiries given to me and mark them done',    ['shelf']],
  ['expiry.decide',      'Expiries',      'Decide what happens to the expiries sent (return, repricing, merchandiser, sales)', []],
  ['competitors.compare', 'Competitors',  "Scan items and record a competitor's prices to compare with ours",   ['floor_manager']],
];
const PERMISSION_KEYS = PERMISSIONS.map(p => p[0]);

// Which permissions open which section of the app (any one of them is enough).
const SECTION_PERMS = {
  sellouts: ['sellouts.view'], onlinepromo: ['sellouts.online', 'sellouts.view'], /* creditnotes: removed (owner, 2026-10-12) */ promotions: ['promotions.view'],
  vendors: ['vendors.manage', 'vendors.receive'], pricecheck: ['floorcheck.do', 'floorcheck.manage', 'labels.scan', 'labels.print', 'vendors.manage'], warehouse: ['vendors.manage', 'vendors.receive'], stockcontrol: ['vendors.manage'], performance: ['vendors.manage'], pricing: ['vendors.manage'], rentals: ['rentals.view', 'rentals.map'],
  delivery: ['delivery.orders', 'delivery.settle', 'delivery.customers', 'delivery.reports', 'delivery.manage', 'sellouts.online'],
  cash: ['cash.view'], cashnotify: ['cash.view'], cashcount: ['cashcount.count', 'cashcount.reconcile', 'cashcount.view'], /* floorcheck: removed (owner, 2026-10-12) */ _floorcheck_removed: ['floorcheck.do', 'floorcheck.manage', 'rentals.spotcheck'],
  labels: ['labels.scan', 'labels.print'], toolcheck: ['tools.convert'], activity: ['activity.view'], tools: ['tools.convert'], scanperf: ['vendors.manage'], produce: ['vendors.manage'], promoladies: ['promoladies.manage'], schedule: ['schedule.manage', 'schedule.edit'], staff: ['staff.manage'],
  expiries: ['expiry.manage', 'expiry.work', 'expiry.decide'], competitors: ['competitors.compare'], pts: ['vendors.manage'], customers: ['vendors.manage'], payappts: ['payments.appointments'],
};
// Within a group, the first permission ("view") is needed by the others (the Users editor keeps that true).
const PERMISSION_GROUPS = [...new Set(PERMISSIONS.map(p => p[1]))];

function rolePermissions(role) {
  if (role === 'admin') return new Set(PERMISSION_KEYS);
  return new Set(PERMISSIONS.filter(p => p[3].includes(role)).map(p => p[0]));
}
// Effective permissions: role template + this user's overrides ({ perm: true|false }).
function effectivePermissions(role, overrides) {
  const set = rolePermissions(role);
  if (role === 'admin') return set;
  Object.entries(overrides || {}).forEach(([k, on]) => { if (on) set.add(k); else set.delete(k); });
  return set;
}

// Loads the signed-in user's permissions (auth.js calls this before starting the app).
// Before migration 014 is applied, falls back to the role template.
async function loadMyPermissions() {
  Session.perms = rolePermissions(Session.role);
  if (Session.role === 'admin') return;
  const { data, error } = await sb.rpc('my_permissions');
  if (error) { console.warn('Permissions: using the role defaults', error.message); return; }
  if (Array.isArray(data)) Session.perms = new Set(data);
}

// can('sellouts.edit') — any of several: can('floorcheck.do', 'floorcheck.manage')
function can(...perms) { return Session.role === 'admin' || perms.some(p => Session.perms && Session.perms.has(p)); }
