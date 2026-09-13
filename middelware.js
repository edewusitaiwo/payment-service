import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import catchAsync from './utils/catchAsync.js';
import AppError from './utils/appError.js';
import axios from 'axios';

export const protect = catchAsync(async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return next(
      new AppError('You are not logged in. Please log in to get access.', 401),
    );
  }

  const decoded = jwt.verify(token, process.env.JWT_SECRET);

  const response = await axios.get(
    `${process.env.USER_SERVICE_URL}/api/v1/users/me`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );

  const currentUser = response.data.data.user;

  if (!currentUser) {
    return next(
      new AppError(
        'This user belonging to this account is no longer exists',
        401,
      ),
    );
  }

  req.user = currentUser;

  next();
});

export const restrictTo = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return next(
        new AppError('You do not have permission to perform this action', 403),
      );
    }
    next();
  };
};
