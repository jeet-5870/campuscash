import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './services/api';
import { check } from './utils';

export function useApi(path) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const settle = (next) => {
      if (!controller.signal.aborted) setState({ ...next, loading: false });
    };
    setState((previous) => ({ ...previous, error: null, loading: true }));
    api.get(path, { signal: controller.signal }).then(
      (data) => settle({ data, error: null }),
      (error) => settle({ data: null, error }),
    );
    return () => controller.abort();
  }, [path, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { ...state, reload };
}

// Counts down in seconds. Used to match the server's one-email-a-minute limit.
export function useCooldown(initial = 0) {
  const [remaining, setRemaining] = useState(initial);
  useEffect(() => {
    if (remaining <= 0) return undefined;
    const timer = setTimeout(() => setRemaining((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [remaining]);
  return [remaining, setRemaining];
}

export function useDebounced(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function useAction() {
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);
  const busy = useRef(false); // State alone updates too late to stop a double click.

  const run = useCallback(async (task, name = true) => {
    if (busy.current) return;
    busy.current = true;
    setPending(name);
    setError(null);
    try {
      await task();
    } catch (caught) {
      setError(caught);
    } finally {
      busy.current = false;
      setPending(null);
    }
  }, []);

  return { pending, error, run };
}

const trimmed = (values) => Object.fromEntries(Object.entries(values).map(([name, value]) => (
  [name, typeof value === 'string' && name !== 'password' ? value.trim() : value]
)));

export function useForm(initial, rules, onSubmit) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const { pending, error, run } = useAction();

  const set = (name, value) => {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
  };
  const bind = (name) => ({
    name, value: values[name], error: errors[name], onChange: (event) => set(name, event.target.value),
  });
  const bindCheck = (name) => ({
    name, checked: values[name], error: errors[name], onChange: (event) => set(name, event.target.checked),
  });

  const submit = (event) => {
    event.preventDefault();
    const found = check(values, typeof rules === 'function' ? rules(values) : rules);
    setErrors(found);
    const [firstInvalid] = Object.keys(found);
    if (firstInvalid) {
      event.currentTarget.elements.namedItem(firstInvalid)?.focus?.();
      return;
    }
    run(async () => {
      try {
        await onSubmit(trimmed(values));
      } catch (caught) {
        setErrors(caught.fields || {});
        throw caught;
      }
    });
  };

  // Field errors also raise the banner, which goes away once every field is fixed.
  const hasFieldErrors = Object.values(errors).some(Boolean);
  const summary = error || (hasFieldErrors ? { message: 'Check the highlighted fields.', fields: errors } : null);

  return { values, bind, bindCheck, submit, pending, error: summary };
}
