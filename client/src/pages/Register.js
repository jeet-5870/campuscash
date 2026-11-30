import { Link, useSearchParams } from 'react-router-dom';
import { AuthLayout } from '../components/Layout';
import { Button, CityList, Field, FormError } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useForm } from '../hooks';
import { email, link, newPassword, optional, phone, text, whole } from '../utils';

const ROLES = [
  ['student', 'Student', 'Find admissions and earn'],
  ['college', 'College', 'Post admission openings'],
  ['brand', 'Brand', 'Hire student creators'],
];

// [name, label, rule, input props]
const city = ['city', 'City', text(60), { list: 'cities', autoComplete: 'address-level2' }];
const website = ['website', 'Website', optional(link()), { type: 'url', placeholder: 'https://', optional: true }];
const PROFILE_FIELDS = {
  student: [
    city,
    ['education_level', 'Current education', optional(text(60)), { optional: true, placeholder: 'Class 12 (PCB)' }],
    ['instagram_handle', 'Instagram handle', optional(text(60)), { optional: true, placeholder: '@yourname' }],
    ['youtube_channel', 'YouTube channel', optional(text(100)), { optional: true }],
    ['followers_count', 'Total followers', optional(whole(0, 100000000)), {
      optional: true, inputMode: 'numeric', hint: 'Some campaigns set a minimum. You cannot change this later yet.',
    }],
  ],
  college: [
    ['college_name', 'College name', text(150), { autoComplete: 'organization' }],
    city,
    ['address', 'Address', optional(text(250)), { optional: true }],
    website,
  ],
  brand: [
    ['company_name', 'Company name', text(150), { autoComplete: 'organization' }],
    ['industry', 'Industry', text(80)],
    ['city', 'City', optional(text(60)), { list: 'cities', optional: true }],
    website,
  ],
};

const ACCOUNT_RULES = { name: text(100, 2), email, phone: optional(phone), password: newPassword };

const profileRules = (role) => Object.fromEntries(PROFILE_FIELDS[role].map(([name, , rule]) => [name, rule]));

const INITIAL = Object.fromEntries([
  ['role', 'student'],
  ...Object.keys(ACCOUNT_RULES).map((name) => [name, '']),
  ...Object.values(PROFILE_FIELDS).flat().map(([name]) => [name, '']),
]);

export default function Register() {
  const { register } = useAuth();
  const [params] = useSearchParams();
  const preset = params.get('role');
  const form = useForm(
    ROLES.some(([value]) => value === preset) ? { ...INITIAL, role: preset } : INITIAL,
    ({ role }) => ({ ...ACCOUNT_RULES, ...profileRules(role) }),
    (values) => {
      const keys = ['role', ...Object.keys(ACCOUNT_RULES), ...Object.keys(profileRules(values.role))];
      return register(Object.fromEntries(keys.map((key) => [key, values[key]])));
    },
  );
  const { role } = form.values;

  return (
    <AuthLayout title="Create an account">
      <form onSubmit={form.submit} noValidate>
        <fieldset className="choices">
          <legend>I am joining as a</legend>
          {ROLES.map(([value, label, description]) => (
            <label key={value}>
              <input type="radio" {...form.bind('role')} value={value} checked={role === value} />
              <strong>{label}</strong>
              <span>{description}</span>
            </label>
          ))}
        </fieldset>
        <Field label={role === 'student' ? 'Full name' : 'Contact person'} autoComplete="name" {...form.bind('name')} />
        <Field label="Email" type="email" autoComplete="email" {...form.bind('email')} />
        <Field label="Mobile number" optional type="tel" autoComplete="tel-national" {...form.bind('phone')} />
        <Field label="Password" type="password" autoComplete="new-password" hint="At least 8 characters" {...form.bind('password')} />
        {PROFILE_FIELDS[role].map(([name, label, , props]) => (
          <Field key={`${role}-${name}`} label={label} {...props} {...form.bind(name)} />
        ))}
        <CityList />
        <FormError error={form.error} />
        <Button type="submit" pending={form.pending}>Create account</Button>
      </form>
      <p>Already registered? <Link to="/login">Log in</Link></p>
    </AuthLayout>
  );
}
