import { Suspense } from "react";

import { VerifyScreen } from "@/components/VerifyScreen";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-mist">Opening the verifier…</p>}>
      <VerifyScreen />
    </Suspense>
  );
}
