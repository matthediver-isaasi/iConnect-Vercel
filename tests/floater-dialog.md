# Floater editor scrolling

Run `npm run test:floater-dialog:browser`.

The test bundles the real `FloaterManagementPage`, shared Radix dialog/select
primitives, and freshly compiled application CSS. Only authentication and data
clients are replaced inside the test bundle. Every data request is intercepted;
unexpected requests fail the test and external traffic is blocked. Application
authentication, backend code, and shared dialog behavior are not changed.

## Baseline observation

Before the fix, a 1024×480 create dialog had a 430px client height but a 3132px
scroll height. Its computed grid rows were `64px 2952px 36px`: the settings
child retained its full content height, with the footer starting around
3097px down the screen. Edit mode with expanded popup settings was larger.
The Radix body scroll lock was active.

Native wheel scrolling **did** change the outer dialog's scroll offset in the
isolated reproduction. This was not a missing overflow class or proof of a
universal wheel-event failure. The existing layout gave scroll ownership to
the entire dialog, not a shrinkable settings area, so the title, close control,
and actions could not remain accessible together.

The fix locally replaces that grid with a bounded flex column, a shrinkable
settings scroller, and non-scrolling header/footer. A narrow-screen management
header adjustment also prevents the opener row from expanding the mobile
layout viewport before the modal opens.

## Checks

- Create and edit at 1024×480, 360×560, and 667×375.
- Wheel and native touch gestures change the settings scroll offset; actual
  field geometry moves while header geometry stays fixed.
- Background scrolling stays locked; title, Close, Cancel, and save actions
  stay within the viewport.
- URL popup dimensions, form selection, webhook fields, and repeated action
  changes remain usable and retain entered values.
- Keyboard Tab navigation reaches bottom settings through 35 site targets,
  remains trapped in the dialog, and reveals focused controls.
- Long unbroken target labels do not create horizontal settings overflow.
- Existing zero/false values, descriptions and target selections survive
  mocked updates; required-field validation prevents premature creation.
- Mocked image upload and create/update submissions, Cancel, Close, reopening,
  and the separate delete-confirmation Cancel path work without live writes.

The normal workspace preview reports `Tenant not found`; a live authenticated
tenant session was not verified. These checks prove the actual editor layout
and interactions against isolated data, not production access or persistence.
