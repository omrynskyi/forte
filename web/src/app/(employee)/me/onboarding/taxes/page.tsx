import { OnboardingStep } from "@/features/onboarding/wizard";

export const metadata = { title: "Onboarding: taxes" };

export default function EmployeeMeOnboardingTaxesPage() {
  return <OnboardingStep step={2} />;
}
