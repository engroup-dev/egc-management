/** Fixed label of a test build; clicks pass through it. Nothing in a normal build. */
export default function TestBanner() {
  if (!__TEST_BUILD__) return null;

  return (
    <div
      dir="rtl"
      className="pointer-events-none fixed left-1/2 top-0 z-[10000] -translate-x-1/2 rounded-b-lg bg-red-600 px-4 py-1 text-sm font-bold text-white shadow"
    >
      نسخة تجريبية
    </div>
  );
}
