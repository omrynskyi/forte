import { PageHeader } from "@/components/ui";
import { AddEmployee } from "@/features/employees/add-employee";
import { EmployeeList } from "@/features/employees/list";

export const metadata = { title: "Employees" };

export default function StaffEmployeesPage() {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-12 p-8">
      <PageHeader
        eyebrow="Employees"
        title="Your team"
        lead="Add people, set their pay and send invites. Payroll is blocked for anyone who hasn't finished onboarding."
      />
      <EmployeeList />
      <AddEmployee />
    </div>
  );
}
