"use client";

// C-06 (EMP-2/3): pay history, newest first, and the "Change pay" form. Pay is typed in dollars and
// sent as integer cents. Hidden on your own record; a 403 from the API is still shown in plain words.
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Banner, Button, DateField, ErrorState, LoadingState, MoneyField, Select, Table, Tag } from "@/components/ui";
import type { TableColumn } from "@/components/ui";
import { $api } from "@/lib/api/client";
import type { Schemas } from "@/lib/api/client";

import type { PayType } from "./helpers";
import {
  changePayError,
  formatDate,
  payHistoryRows,
  toCompensationBody,
  todayIso,
  validateChangePay,
} from "./record-helpers";
import type { ChangePayErrors, ChangePayForm, PayHistoryRow } from "./record-helpers";

const COLUMNS: Array<TableColumn<PayHistoryRow>> = [
  {
    key: "effective",
    header: "Effective",
    cell: (r) => (
      <span className="flex flex-wrap items-center gap-2">
        <span className={r.tag === "current" ? "font-medium" : undefined}>{r.effective}</span>
        {r.tag && <Tag tone="quiet">{r.tag === "current" ? "Current" : "Scheduled"}</Tag>}
      </span>
    ),
  },
  { key: "pay", header: "Pay", cell: (r) => <span className="num">{r.pay}</span> },
  { key: "setBy", header: "Set by", muted: true, cell: (r) => r.setBy },
];

export function PayHistory({ employee, own }: { employee: Schemas["EmployeeOut"]; own: boolean }) {
  const history = $api.useQuery("get", "/api/employees/{employee_id}/compensations", {
    params: { path: { employee_id: employee.id } },
  });
  const former = employee.status === "terminated";
  const canChange = !own && !former;
  const [changing, setChanging] = useState(false);

  return (
    <section className="flex flex-col gap-4" aria-labelledby="pay-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-1">
          <h2 id="pay-heading" className="text-heading m-0">
            Pay history
          </h2>
          <p className="m-0 text-sm text-ink-soft">Each change has an effective date. It never touches pay that&apos;s already approved.</p>
        </div>
        {canChange && (
          <Button size="sm" aria-expanded={changing} aria-controls="change-pay" onClick={() => setChanging((v) => !v)}>
            {changing ? "Close" : "Change pay"}
          </Button>
        )}
      </div>
      {canChange && changing && <ChangePay employee={employee} />}
      {history.isPending ? (
        <LoadingState label="Loading pay history" />
      ) : history.error ? (
        <ErrorState error={history.error} onRetry={() => void history.refetch()} title="We couldn't load pay history" />
      ) : history.data.length === 0 ? (
        <p className="m-0 text-[15px] text-ink-soft">No pay rate has been set yet.</p>
      ) : (
        <Table
          caption="Pay history, newest first"
          columns={COLUMNS}
          rows={payHistoryRows(history.data, todayIso())}
          rowKey={(r) => r.id}
        />
      )}
    </section>
  );
}

function ChangePay({ employee }: { employee: Schemas["EmployeeOut"] }) {
  const queryClient = useQueryClient();
  const save = $api.useMutation("post", "/api/employees/{employee_id}/compensations");
  const [form, setForm] = useState<ChangePayForm>(() => ({
    payType: employee.compensation?.pay_type ?? "hourly",
    amount: "",
    effectiveDate: todayIso(),
  }));
  const [errors, setErrors] = useState<ChangePayErrors>({});
  const [saved, setSaved] = useState<string | null>(null);

  const set = <K extends keyof ChangePayForm>(key: K, value: ChangePayForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
    setSaved(null);
    save.reset();
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const found = validateChangePay(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaved(null);
    const effective = form.effectiveDate;
    save.mutate(
      { params: { path: { employee_id: employee.id } }, body: toCompensationBody(form) },
      {
        onSuccess: () => {
          setSaved(effective);
          setForm((f) => ({ ...f, amount: "" }));
          void queryClient.invalidateQueries({
            queryKey: $api.queryOptions("get", "/api/employees/{employee_id}/compensations", {
              params: { path: { employee_id: employee.id } },
            }).queryKey,
          });
          void queryClient.invalidateQueries({
            queryKey: $api.queryOptions("get", "/api/employees/{employee_id}", {
              params: { path: { employee_id: employee.id } },
            }).queryKey,
          });
          void queryClient.invalidateQueries({ queryKey: $api.queryOptions("get", "/api/employees", {}).queryKey });
        },
      },
    );
  };

  const hourly = form.payType === "hourly";

  return (
    <form
      id="change-pay"
      noValidate
      onSubmit={submit}
      aria-labelledby="change-pay-heading"
      className="flex flex-col gap-5 rounded-lg border border-line bg-card p-6"
    >
      <h3 id="change-pay-heading" className="text-subtitle m-0">
        Change pay
      </h3>
      {saved && (
        <Banner tone="info" title="Pay change saved">
          The new pay starts {formatDate(saved)}.
        </Banner>
      )}
      {save.error && (
        <Banner tone="alert" title="We couldn't save this pay change">
          {changePayError(save.error)}
        </Banner>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-x-4 gap-y-5">
        <Select
          label="Pay type"
          value={form.payType}
          onChange={(e) => set("payType", e.target.value as PayType)}
          options={[
            { value: "hourly", label: "Hourly" },
            { value: "salary", label: "Salary" },
          ]}
        />
        <MoneyField
          label={hourly ? "New hourly rate" : "New yearly salary"}
          value={form.amount}
          onChange={(value) => set("amount", value)}
          error={errors.amount}
          hint={hourly ? "Dollars per hour, like 25.50." : "Dollars per year, like 78,000."}
        />
        <DateField
          label="Effective date"
          value={form.effectiveDate}
          onChange={(value) => set("effectiveDate", value)}
          error={errors.effectiveDate}
        />
      </div>
      <div className="flex flex-wrap items-center gap-4 border-t border-line pt-5">
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save pay change"}
        </Button>
        <span className="text-note">Written to the audit log with your name.</span>
      </div>
    </form>
  );
}
