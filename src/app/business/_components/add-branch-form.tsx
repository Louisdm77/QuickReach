"use client";

import { useActionState } from "react";
import type { CityOption } from "@/modules/geo";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";
import { addBranchAction } from "../actions";
import { BranchFields } from "./branch-fields";

export function AddBranchForm({ organizationId, slug, cities }: { organizationId: string; slug: string; cities: CityOption[] }) {
  const [state, action] = useActionState(addBranchAction.bind(null, organizationId, slug), {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate key={state.ok ? state.message : "form"}>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      <BranchFields cities={cities} values={state.ok ? undefined : state.values} errors={state.fieldErrors} />
      <SubmitButton pendingLabel="Adding...">Add branch</SubmitButton>
    </form>
  );
}
