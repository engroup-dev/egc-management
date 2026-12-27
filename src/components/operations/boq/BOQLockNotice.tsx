import { Lock, RefreshCw } from "lucide-react";
import Button from "../../ui/Button";

const box =
  "mb-3 flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800";

/** On a type that is in a contractor agreement. */
export function BOQLockedNotice() {
  return (
    <div className={box} role="status">
      <Lock className="w-4 h-4 shrink-0" />
      <span>
        هذا النوع مضاف لاتفاقية مقاول، للعرض فقط. التعديل يكون في الاتفاقية، والبنود
        الجديدة تنضاف في نوع جديد.
      </span>
    </div>
  );
}

/** We couldn't find out which types are locked, so none can be edited. */
export function BOQLockCheckFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className={box} role="alert">
      <Lock className="w-4 h-4 shrink-0" />
      <span className="flex-1">
        تعذر التحقق من الأنواع المضافة لاتفاقيات، التعديل موقوف لحد ما ينجح التحقق.
      </span>
      <Button size="xs" variant="ghost" className="gap-1" onClick={onRetry}>
        <RefreshCw className="w-3.5 h-3.5" />
        إعادة المحاولة
      </Button>
    </div>
  );
}
