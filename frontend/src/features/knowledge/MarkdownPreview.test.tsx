import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarkdownPreview } from './MarkdownPreview';

describe('Knowledge Markdown preview', () => {
  it('does not render raw HTML, event handlers, or executable links', () => {
    const { container } = render(<MarkdownPreview markdown={'<script>alert(1)</script>\n\n<a href="javascript:alert(1)" onclick="alert(2)">unsafe</a>\n\n[bad](javascript:alert(3))'} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('[onclick]')).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.getByText('unsafe').tagName).toBe('P');
  });

  it('keeps fenced code inert and does not request remote images', () => {
    const { container } = render(<MarkdownPreview markdown={'```html\n<img src=x onerror=alert(1)>\n```\n\n![remote](https://images.example.test/p.png)'} />);
    expect(container.querySelector('pre code')?.textContent).toContain('onerror');
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(/External image hidden/)).toBeTruthy();
  });

  it('renders GFM tables and aliased wiki links', () => {
    render(<MarkdownPreview markdown={'| Name |\n| --- |\n| Zen |\n\n[[Training Notes|training]]'} />);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'training' }).getAttribute('href')).toContain('/knowledge?resolve=Training%20Notes');
  });
});
