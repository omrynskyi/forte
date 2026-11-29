import { PaystubList } from "@/features/paystubs/paystub-list";

export const metadata = { title: "Paystubs" };

// D-05 owns this page and the features/paystubs components (not pdf-button.tsx, that is D-06).
export default function EmployeeMePaystubsPage() {
  return <PaystubList />;
}
