import type { MetaFunction } from "react-router";
import {
  privacyPolicyEffectiveDate,
  privacyPolicySections,
} from "../components/privacy-policy";

export const meta: MetaFunction = () => [
  { title: "Privacy Policy | Pickwise: Product Compare" },
  {
    name: "description",
    content: "Privacy Policy for Pickwise: Product Compare by Axtrics.",
  },
];

export default function PrivacyPolicyPage() {
  return (
    <main style={styles.main}>
      <article style={styles.article}>
        <p style={styles.eyebrow}>PICKWISE: PRODUCT COMPARE</p>
        <h1 style={styles.title}>Privacy Policy</h1>
        <p style={styles.intro}>
          This Privacy Policy explains how Axtrics processes information through Pickwise: Product Compare.
        </p>
        <p style={styles.effective}>Effective date: {privacyPolicyEffectiveDate}</p>

        {privacyPolicySections.map((section) => (
          <section key={section.heading} style={styles.section}>
            <h2 style={styles.heading}>{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph} style={styles.paragraph}>
                {paragraph}
              </p>
            ))}
          </section>
        ))}

        <section style={styles.section}>
          <h2 style={styles.heading}>Contact us</h2>
          <p style={styles.paragraph}>
            For privacy questions or requests, contact Axtrics at{" "}
            <a href="mailto:axtrics.business@gmail.com" style={styles.link}>
              axtrics.business@gmail.com
            </a>
            .
          </p>
        </section>
      </article>
    </main>
  );
}

const styles = {
  main: {
    minHeight: "100vh",
    background: "#f6f6f7",
    color: "#202223",
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    padding: "48px 20px",
  },
  article: {
    maxWidth: 820,
    margin: "0 auto",
    background: "#ffffff",
    border: "1px solid #e1e3e5",
    borderRadius: 16,
    padding: "clamp(24px, 5vw, 56px)",
    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.04)",
  },
  eyebrow: {
    margin: "0 0 12px",
    color: "#616a75",
    fontSize: 12,
    fontWeight: 700,
    letterSpacing: "0.08em",
  },
  title: { margin: 0, fontSize: "clamp(32px, 6vw, 46px)", lineHeight: 1.1 },
  intro: { margin: "20px 0 8px", fontSize: 18, lineHeight: 1.6 },
  effective: { margin: 0, color: "#616a75", fontSize: 14 },
  section: { marginTop: 36 },
  heading: { margin: "0 0 12px", fontSize: 22, lineHeight: 1.3 },
  paragraph: { margin: "10px 0 0", fontSize: 16, lineHeight: 1.7 },
  link: { color: "#005bd3" },
} as const;
