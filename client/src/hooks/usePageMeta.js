import { useEffect } from 'react';

const DEFAULT_DESCRIPTION = document.querySelector('meta[name="description"]')?.content || '';

function setMeta(attribute, key, value) {
  let tag = document.head.querySelector(`meta[${attribute}="${key}"]`);
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(attribute, key);
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', value);
}

export default function usePageMeta({ title, description }) {
  useEffect(() => {
    const text = description || DEFAULT_DESCRIPTION;
    document.title = title;
    setMeta('name', 'description', text);
    setMeta('property', 'og:title', title);
    setMeta('property', 'og:description', text);
  }, [title, description]);
}
