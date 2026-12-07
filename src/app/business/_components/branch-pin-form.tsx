"use client";

import { useActionState } from "react";
import type { Circle } from "@/platform/maps";
import { Alert, LocationPicker, MapView, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";
import { moveBranchPinAction } from "../actions";
import { searchPlacesAction } from "../../_lib/place-actions";

/** Shows a branch on the map; owners and managers can move its pin. */
export function BranchPin({
  organizationId,
  slug,
  branch,
  area,
  canEdit,
}: {
  organizationId: string;
  slug: string;
  branch: { id: string; name: string; latitude: number; longitude: number };
  area: Circle | null;
  canEdit: boolean;
}) {
  const [state, action] = useActionState(moveBranchPinAction.bind(null, organizationId, slug), {} as FormState);
  const here = { latitude: branch.latitude, longitude: branch.longitude };
  return (
    <div className="flex flex-col gap-2">
      <MapView center={here} zoom={15} circle={area} markers={[{ ...here, label: branch.name, tone: "pickup" }]} label={`Map showing ${branch.name}`} className="h-40" />
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      {canEdit && (
        <details>
          <summary className="cursor-pointer text-primary">Pin in the wrong place?</summary>
          <form action={action} className="mt-3 flex flex-col gap-3" key={state.ok ? state.message : "pin"}>
            {state.error && <Alert tone="danger">{state.error}</Alert>}
            <input type="hidden" name="branchId" value={branch.id} />
            <LocationPicker
              gpsFirst
              search={searchPlacesAction}
              defaultValue={{ ...here, accuracyM: null }}
              area={area}
              error={state.fieldErrors?.latitude}
              intro={`Move the map until the red pin is exactly on ${branch.name}.`}
              gpsHint="Best if you are standing at the branch right now."
            />
            <SubmitButton pendingLabel="Saving...">Save new pin</SubmitButton>
          </form>
        </details>
      )}
    </div>
  );
}
