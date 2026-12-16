const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const HOTEL_ROLES = [
  'super_admin',
  'manager',
  'reception',
  'housekeeping',
  'kitchen',
];

const TOUR_ROLES = [
  'sales_agent',
  'operations',
  'accounts',
];

const USER_ROLES = [...HOTEL_ROLES, ...TOUR_ROLES];

const userSchema = new mongoose.Schema(
  {
    employeeCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      sparse: true,
      unique: true,
    },
    mobile: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: USER_ROLES,
      required: true,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    mustChangePassword: {
      type: Boolean,
      default: true,
    },
    refreshTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

userSchema.methods.comparePassword = async function comparePassword(plainText) {
  return bcrypt.compare(plainText, this.passwordHash);
};

userSchema.statics.hashPassword = async function hashPassword(plainText) {
  return bcrypt.hash(plainText, 12);
};

userSchema.statics.ROLES = USER_ROLES;
userSchema.statics.HOTEL_ROLES = HOTEL_ROLES;
userSchema.statics.TOUR_ROLES = TOUR_ROLES;

module.exports = mongoose.model('User', userSchema);
