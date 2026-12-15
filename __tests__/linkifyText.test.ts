import { describe, expect, it } from 'vitest';
import { linkifyText } from '@/lib/emails/layout';

describe('linkifyText', () => {
  it('turns [text](url) into a named link', () => {
    const html = linkifyText('Lue [kämppäohje](https://drive.google.com/file/d/abc/view).');
    expect(html).toContain('<a href="https://drive.google.com/file/d/abc/view"');
    expect(html).toContain('>kämppäohje</a>.');
    expect(html).not.toContain('](');
  });

  it('links bare URLs without swallowing trailing punctuation, and emails as mailto', () => {
    const html = linkifyText(
      'Katso https://example.com/a. Kysy: paavali.keppo@pitkajarvenvaeltajat.fi',
    );
    expect(html).toContain('<a href="https://example.com/a"');
    expect(html).toContain('</a>. Kysy');
    expect(html).toContain('href="mailto:paavali.keppo@pitkajarvenvaeltajat.fi"');
  });

  it('escapes HTML and never links non-http schemes', () => {
    const html = linkifyText('<script>x</script> [klik](javascript:alert(1))');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="javascript');
  });
});
