const { z } = require('zod');
const Room = require('../models/Room');
const Stay = require('../models/Stay');
const HousekeepingTask = require('../models/HousekeepingTask');
const Setting = require('../models/Setting');
const ApiError = require('../utils/ApiError');
const { logAudit } = require('../services/auditService');
const { createNotification } = require('../services/notificationService');

const checkInSchema = z.object({
  roomId: z.string().min(1, 'Room is required'),
  guestName: z.string().trim().min(2, 'Guest name is required'),
  guestPhone: z.string().trim().optional().default(''),
  guestCount: z.coerce.number().int().min(1).max(10).optional().default(1),
  expectedCheckOutAt: z.string().optional(),
});

/**
 * Compute default expected checkout time (next occurrence of hotel's configured defaultCheckOutTime, e.g. 11:00 AM).
 */
async function computeDefaultCheckOutDate() {
  const config = await Setting.getConfig();
  const [hh, mm] = (config.defaultCheckOutTime || '11:00').split(':').map(Number);
  const now = new Date();
  const target = new Date(now);
  target.setDate(target.getDate() + 1);
  target.setHours(hh, mm, 0, 0);
  return target;
}

/**
 * Core checkout transition used by both manual reception check-out and automated 11:00 AM cron.
 */
async function performCheckOut({ stayId, actor = null, checkOutType = 'manual', ipAddress = '' }) {
  const stay = await Stay.findById(stayId);
  if (!stay || stay.status !== 'active') {
    throw new ApiError(400, 'Active stay not found');
  }

  const room = await Room.findById(stay.roomId);
  if (!room) {
    throw new ApiError(404, 'Room not found');
  }

  stay.status = 'checked_out';
  stay.actualCheckOutAt = new Date();
  stay.checkOutType = checkOutType;
  stay.checkedOutBy = actor?._id || null;
  await stay.save();

  // Create automatic housekeeping cleaning task
  const task = await HousekeepingTask.create({
    roomId: room._id,
    stayId: stay._id,
    status: 'pending',
    submissionCycle: 1,
  });

  room.status = 'cleaning';
  room.currentStayId = null;
  room.currentTaskId = task._id;
  await room.save();

  await logAudit({
    actor,
    action: checkOutType === 'auto' ? 'AUTO_CHECKOUT' : 'MANUAL_CHECKOUT',
    entityType: 'Stay',
    entityId: stay._id,
    summary: `${checkOutType === 'auto' ? 'Auto checkout' : actor?.name + ' checked out'} Room ${room.roomNumber} (${stay.guestName}) -> Cleaning task created`,
    metadata: { roomNumber: room.roomNumber, taskId: task._id },
    ipAddress,
  });

  await createNotification({
    targetRole: 'housekeeping',
    type: checkOutType === 'auto' ? 'auto_checkout' : 'cleaning_task_created',
    title: `Room ${room.roomNumber} needs cleaning`,
    message: `Guest checked out (${checkOutType}). Please clean Room ${room.roomNumber} and upload 5 verification photos.`,
    entityType: 'HousekeepingTask',
    entityId: task._id,
  });

  return { stay, room, task };
}

async function checkIn(req, res, next) {
  try {
    const { roomId, guestName, guestPhone, guestCount, expectedCheckOutAt } = req.body;

    const room = await Room.findById(roomId);
    if (!room) {
      throw new ApiError(404, 'Room not found');
    }
    if (room.status !== 'available') {
      throw new ApiError(400, `Room ${room.roomNumber} is currently ${room.status} and cannot be checked in`);
    }

    const expectedOut = expectedCheckOutAt
      ? new Date(expectedCheckOutAt)
      : await computeDefaultCheckOutDate();

    const stay = await Stay.create({
      roomId: room._id,
      guestName,
      guestPhone,
      guestCount,
      checkInAt: new Date(),
      expectedCheckOutAt: expectedOut,
      status: 'active',
      checkedInBy: req.user._id,
    });

    room.status = 'occupied';
    room.currentStayId = stay._id;
    room.currentTaskId = null;
    await room.save();

    await logAudit({
      actor: req.user,
      action: 'CHECK_IN',
      entityType: 'Stay',
      entityId: stay._id,
      summary: `${req.user.name} checked in ${guestName} to Room ${room.roomNumber}`,
      metadata: { roomNumber: room.roomNumber, expectedCheckOutAt: expectedOut },
      ipAddress: req.ip,
    });

    res.status(201).json({ success: true, data: { stay, room } });
  } catch (err) {
    next(err);
  }
}

async function checkOut(req, res, next) {
  try {
    const { stayId } = req.params;
    const result = await performCheckOut({
      stayId,
      actor: req.user,
      checkOutType: 'manual',
      ipAddress: req.ip,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

async function listActiveStays(req, res, next) {
  try {
    const stays = await Stay.find({ status: 'active' })
      .populate('roomId', 'roomNumber floor type ratePerNight status')
      .populate('checkedInBy', 'name employeeCode')
      .sort({ expectedCheckOutAt: 1 });
    res.json({ success: true, data: stays });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  checkInSchema,
  performCheckOut,
  checkIn,
  checkOut,
  listActiveStays,
};
