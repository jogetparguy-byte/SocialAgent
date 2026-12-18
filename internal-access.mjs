const normalize=email=>email?.trim().toLowerCase()
export const internalEmails=[...new Set([
  process.env.SOCIALAGENT_ADMIN_EMAIL,
  ...(process.env.SOCIALAGENT_TEST_EMAILS||'').split(',')
].map(normalize).filter(Boolean))]

export const isInternalEmail=email=>internalEmails.includes(normalize(email))
