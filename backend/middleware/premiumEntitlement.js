const School = require('../models/School');

const getTodayDateOnly = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts
      .filter((part) => part.type === 'year' || part.type === 'month' || part.type === 'day')
      .map((part) => [part.type, part.value])
  );

  return `${values.year}-${values.month}-${values.day}`;
};

const normalizeDateOnly = (value) => {
  if (typeof value !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;

  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }

  return value;
};

const evaluatePremiumEntitlement = (school, today = getTodayDateOnly()) => {
  if (!school) {
    return { allowed: false, reason: 'missing_school' };
  }
  if (school.plan !== 'premium') {
    return { allowed: false, reason: 'not_premium' };
  }
  if (school.is_active !== true) {
    return { allowed: false, reason: 'inactive_school' };
  }
  if (school.payment_status !== 'paid') {
    return { allowed: false, reason: 'payment_not_paid' };
  }
  if (school.subscription_status !== 'active') {
    return { allowed: false, reason: 'subscription_not_active' };
  }

  if (school.plan_expires_at === null || school.plan_expires_at === undefined) {
    return { allowed: true, reason: 'lifetime_premium' };
  }

  const expiry = normalizeDateOnly(school.plan_expires_at);
  const currentDate = normalizeDateOnly(today);
  if (!expiry || !currentDate) {
    return { allowed: false, reason: 'invalid_expiry_date' };
  }
  if (expiry < currentDate) {
    return { allowed: false, reason: 'subscription_expired' };
  }

  return { allowed: true, reason: 'active_premium' };
};

const requirePremiumEntitlement = async (req, res, next) => {
  if (!req.user || req.user.role === 'super_user' || !req.user.school_id) {
    return res.status(403).json({
      message: 'Premium AI access is available only to active, paid Premium schools',
      code: 'PREMIUM_ENTITLEMENT_DENIED',
      reason: 'missing_school_context',
    });
  }

  try {
    const school = await School.findByPk(req.user.school_id);
    if (!school) {
      return res.status(403).json({
        message: 'Premium AI access is available only to active, paid Premium schools',
        code: 'PREMIUM_ENTITLEMENT_DENIED',
        reason: 'missing_school',
      });
    }

    const entitlement = evaluatePremiumEntitlement(school);
    if (!entitlement.allowed) {
      return res.status(403).json({
        message: 'Premium AI access is available only to active, paid Premium schools',
        code: 'PREMIUM_ENTITLEMENT_DENIED',
        reason: entitlement.reason,
      });
    }

    req.premiumSchool = school;
    return next();
  } catch (err) {
    console.error('Premium entitlement lookup failed');
    return res.status(500).json({
      message: 'Unable to verify Premium AI access',
      code: 'PREMIUM_ENTITLEMENT_CHECK_FAILED',
    });
  }
};

module.exports = {
  requirePremiumEntitlement,
  evaluatePremiumEntitlement,
  getTodayDateOnly,
};
