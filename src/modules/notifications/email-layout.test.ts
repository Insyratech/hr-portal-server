import { describe, expect, it } from 'vitest';
import { PORTAL_BRAND, PORTAL_BRAND_MARK, renderPortalEmail } from './email-layout';

describe('renderPortalEmail', () => {
  it('builds a black-and-white HTML card with a plain-text portal CTA', () => {
    const { html, text } = renderPortalEmail({
      eyebrow: 'Profile',
      title: 'Your profile was updated',
      greeting: 'Hi Sandip,',
      paragraphs: ['An administrator updated your ERP Portal profile.'],
      cta: { label: 'Sign in', href: 'http://localhost:3000/login' },
    });

    expect(html).toContain(PORTAL_BRAND_MARK);
    expect(html).toContain(`This message was sent by ${PORTAL_BRAND}.`);
    expect(html).not.toContain('HR PORTAL');
    expect(html).toContain('#111111');
    expect(html).toContain('#ffffff');
    expect(html).toContain('Sign in');
    expect(html).toContain('http://localhost:3000/login');
    // Brevo rewrites <a href> to sendibt2 — portal CTAs must stay plain text.
    expect(html).not.toMatch(/<a\b[^>]*href\s*=/i);
    expect(html).not.toContain('<script');
    expect(text).toContain('Hi Sandip,');
    expect(text).toContain('http://localhost:3000/login');
    expect(text).toContain('Copy and paste that address into your browser');
  });

  it('escapes values from the product', () => {
    const { html } = renderPortalEmail({
      title: 'Leave <pending>',
      paragraphs: ['Name: <b>x</b>'],
      details: [{ label: 'Email', value: 'a@b.com' }],
      cta: { label: 'Open', href: 'https://example.com/path?x=<y>"' },
    });
    expect(html).toContain('Leave &lt;pending&gt;');
    expect(html).toContain('Name: &lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('a@b.com');
    expect(html).toContain('https://example.com/path?x=&lt;y&gt;&quot;');
    expect(html).not.toMatch(/<a\b[^>]*href\s*=/i);
  });

  it('renders combined leave reminder sections', () => {
    const { html, text } = renderPortalEmail({
      title: '2 leave approvals waiting',
      paragraphs: ['These leave requests are waiting on you.'],
      sections: [
        {
          title: 'Badur Chakritha · Menstrual Leave',
          details: [
            { label: 'Track', value: 'Handover accepted · Project lead waiting · HR waiting' },
            { label: 'Stage', value: 'Project lead' },
          ],
        },
      ],
    });
    expect(html).toContain('Badur Chakritha · Menstrual Leave');
    expect(html).toContain('Project lead waiting');
    expect(text).toContain('Stage: Project lead');
  });
});
