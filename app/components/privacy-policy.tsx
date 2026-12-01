export const privacyPolicyEffectiveDate = "December 1, 2026";

export const privacyPolicySections = [
  {
    heading: "Information we process",
    paragraphs: [
      "Pickwise processes store information needed to install and operate the app, including the Shopify store domain, app configuration, subscription status, and authentication records.",
      "When a logged-in customer uses Wishlist, we process the Shopify customer ID together with the selected product and variant IDs. We do not request the customer's name, email address, phone number, or postal address for this feature. Guest wishlist selections can be stored locally in the customer's browser.",
      "We may process limited usage and diagnostic information, such as feature actions, timestamps, and technical error details, to provide analytics, maintain security, and improve app reliability.",
    ],
  },
  {
    heading: "How we use information",
    paragraphs: [
      "We use information only to provide product comparison, Product Finder, Wishlist, analytics, billing, support, security, and related app functionality requested by merchants and their customers. We do not use protected customer data for advertising or automated decisions that have legal or similarly significant effects.",
    ],
  },
  {
    heading: "Wishlist storage",
    paragraphs: [
      "Wishlist records may be stored in app-controlled storage and, where enabled, in an app-owned Shopify customer metafield. This data is associated with a customer only by Shopify customer ID and contains the product and variant identifiers needed to restore the wishlist.",
    ],
  },
  {
    heading: "Sharing and sale of data",
    paragraphs: [
      "We do not sell personal data. We share information only with Shopify and service providers that host or support the app, when required to operate the service, comply with law, protect rights and security, or respond to a valid legal request. Service providers are permitted to process data only for the services they provide to us.",
    ],
  },
  {
    heading: "Retention and deletion",
    paragraphs: [
      "We retain personal data only for as long as it is needed to provide the app and meet legal, security, and accounting obligations. Wishlist data is removed when the customer removes an item or wishlist, when a valid customer deletion request is received, or when the relevant store data is deleted after uninstall, subject to any legally required retention period.",
      "We process Shopify's mandatory customer data request, customer redaction, and shop redaction webhooks. Merchants and customers can also contact us to request access, correction, or deletion where applicable.",
    ],
  },
  {
    heading: "Security",
    paragraphs: [
      "We use reasonable administrative, technical, and organizational safeguards designed to protect information, including encrypted network transport, access controls, authenticated Shopify requests, and restricted access to production data. No method of transmission or storage is completely secure.",
    ],
  },
  {
    heading: "Cookies and local storage",
    paragraphs: [
      "The app may use essential cookies or browser storage for authentication, session continuity, guest wishlist functionality, and user preferences. These technologies are used to provide requested functionality and maintain app security.",
    ],
  },
  {
    heading: "Changes to this policy",
    paragraphs: [
      "We may update this Privacy Policy when our practices, services, or legal obligations change. The effective date shown above identifies the latest revision.",
    ],
  },
] as const;

export function PrivacyPolicyModal() {
  return (
    <s-modal id="privacy-policy-modal" heading="Privacy Policy" size="large">
      <s-stack direction="block" gap="base">
        <s-paragraph>
          This Privacy Policy explains how Axtrics processes information through Pickwise: Product Compare.
        </s-paragraph>
        <s-paragraph>Effective date: {privacyPolicyEffectiveDate}</s-paragraph>
        {privacyPolicySections.map((section) => (
          <s-stack direction="block" gap="small" key={section.heading}>
            <s-heading>{section.heading}</s-heading>
            {section.paragraphs.map((paragraph) => (
              <s-paragraph key={paragraph}>{paragraph}</s-paragraph>
            ))}
          </s-stack>
        ))}
        <s-stack direction="block" gap="small">
          <s-heading>Contact us</s-heading>
          <s-paragraph>
            For privacy questions or requests, contact Axtrics at axtrics.business@gmail.com.
          </s-paragraph>
        </s-stack>
      </s-stack>
      <s-button slot="primary-action" variant="primary" commandFor="privacy-policy-modal" command="--hide">
        Done
      </s-button>
    </s-modal>
  );
}

export function AppPrivacyFooter() {
  return (
    <s-box padding="large">
      <s-stack direction="inline" gap="small" alignItems="center" justifyContent="center">
        <s-paragraph color="subdued">© 2026 Axtrics</s-paragraph>
        <s-button variant="tertiary" commandFor="privacy-policy-modal" command="--show">
          Privacy Policy
        </s-button>
      </s-stack>
      <PrivacyPolicyModal />
    </s-box>
  );
}
