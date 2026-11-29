import { OnboardingStep } from "@/features/onboarding/wizard";

export const metadata = { title: "Onboarding: about you" };

export default function EmployeeMeOnboardingAddressPage() {
  return <OnboardingStep step={1} />;
}
