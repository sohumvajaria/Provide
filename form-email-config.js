/**
 * Shared email delivery for static forms (Web3Forms).
 *
 * Use a separate Access Key per form (Web3Forms lets you create multiple).
 * All keys should deliver to provide.nc.team@gmail.com.
 */
window.ProvideFormEmail = {
  endpoint: 'https://api.web3forms.com/submit',
  toEmail: 'provide.nc.team@gmail.com',
  /** Volunteer listing form (volunteer-host.html) */
  volunteerAccessKey: 'f60fec97-d342-4c8d-a2c0-d9a572c5439f',
  /** Contact Us form (contact-us.html) — replace with its own key */
  contactAccessKey: 'a8921b89-d2ae-4b82-a425-dbcd68ed467c',
  /** Join Us form (join-us.html) — replace with its own key */
  joinAccessKey: 'e7a3ba44-08bc-463f-aa4a-e5541f3d36bd',
};
