"use client";
import { Money, Row, Rows } from "@/components/ui";
import type { Schemas } from "@/lib/api/client";

type Totals = Schemas["RunDetail"]["totals"];

/** The company's money for this run. Draft/submitted: what it will cost. Paid: what it cost. */
export function CostRows({ totals, settled }: { totals: Totals; settled?: boolean }) {
  return (
    <section aria-label="Company cost" className="flex flex-col gap-2">
      <Rows>
        <Row label="Gross pay">
          <Money cents={totals.gross_cents} />
        </Row>
        <Row label={<span title="Social Security, Medicare, FUTA, CA SUI and ETT">Employer taxes</span>}>
          <Money cents={totals.employer_taxes_cents} />
        </Row>
        <Row label={settled ? "Total cash used" : "Total cash needed"} total>
          <Money cents={totals.company_cost_cents} />
        </Row>
      </Rows>
      <p className="text-note m-0">
        Of that, <Money cents={totals.net_cents} /> is take-home pay and{" "}
        <Money cents={totals.employee_taxes_cents + totals.deductions_cents} /> is withheld from paychecks.
      </p>
    </section>
  );
}

