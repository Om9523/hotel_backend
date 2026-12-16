const { z } = require('zod');
const Room = require('../models/Room');
const Stay = require('../models/Stay');
const HousekeepingTask = require('../models/HousekeepingTask');
const TaskPhoto = require('../models/TaskPhoto');
const Payment = require('../models/Payment');
const ApiError = require('../utils/ApiError');
const { logAudit } = require('../services/auditService');
const { buildStayBillingMap } = require('../services/stayBillingService');

const createRoomSchema = z.object({
  roomNumber: z.string().trim().min(1, 'Room number is required'),
  floor: z.coerce.number().int().min(0),
  type: z.enum(['Standard', 'Deluxe', 'Executive', 'Suite']),
  ratePerNight: z.coerce.number().min(1, 'Rate per night must be positive'),
  status: z.enum(['available', 'out_of_order']).optional().default('available'),
  notes: z.string().trim().optional().default(''),
});

const updateRoomSchema = z.object({
  roomNumber: z.string().trim().min(1).optional(),
  floor: z.coerce.number().int().min(0).optional(),
  type: z.enum(['Standard', 'Deluxe', 'Executive', 'Suite']).optional(),
  ratePerNight: z.coerce.number().min(1).optional(),
  status: z.enum(['available', 'occupied', 'cleaning', 'ready', 'out_of_order']).optional(),
  notes: z.string().trim().optional(),
});

async function listRooms(req, res, next) {
  try {
    const { floor, status, type, search } = req.query;
    const filter = {};
    if (floor !== undefined && floor !== '') filter.floor = Number(floor);
    if (status) filter.status = status;
    if (type) filter.type = type;
    if (search) {
      filter.roomNumber = new RegExp(search.trim(), 'i');
    }

    const rooms = await Room.find(filter)
      .populate(
        'currentStayId',
        'guestName guestPhone guestCount checkInAt expectedCheckOutAt bookingId roomRate discountAmount amountToPay additionalCharges'
      )
      .populate({
        path: 'currentTaskId',
        select: 'status assignedTo acceptedBy submissionCycle rejectionReason startedAt submittedAt',
        populate: { path: 'assignedTo acceptedBy', select: 'name employeeCode' },
      })
      .sort({ floor: 1, roomNumber: 1 });

    const activeStays = rooms.map((r) => r.currentStayId).filter(Boolean);
    const billingMap = await buildStayBillingMap(activeStays);
    const enrichedRooms = rooms.map((r) => {
      const obj = r.toObject();
      if (obj.currentStayId && obj.currentStayId._id) {
        obj.currentStayId.billing = billingMap.get(obj.currentStayId._id.toString()) || null;
      }
      return obj;
    });

    res.json({ success: true, data: enrichedRooms });
  } catch (err) {
    next(err);
  }
}

async function getRoomHistory(req, res, next) {
  try {
    const room = await Room.findById(req.params.id)
      .populate('currentStayId')
      .populate('currentTaskId');
    if (!room) {
      throw new ApiError(404, 'Room not found');
    }

    const tasks = await HousekeepingTask.find({ roomId: room._id })
      .populate('assignedTo acceptedBy reviewedBy', 'name employeeCode')
      .sort({ createdAt: -1 });

    const taskIds = tasks.map((t) => t._id);
    const photos = await TaskPhoto.find({ taskId: { $in: taskIds } })
      .populate('uploadedBy', 'name employeeCode')
      .sort({ submissionCycle: -1, createdAt: 1 });

    const photosByTask = {};
    for (const p of photos) {
      const tid = p.taskId.toString();
      if (!photosByTask[tid]) photosByTask[tid] = [];
      photosByTask[tid].push(p);
    }

    const history = tasks.map((t) => ({
      ...t.toObject(),
      photos: photosByTask[t._id.toString()] || [],
    }));

    const stays = await Stay.find({ roomId: room._id })
      .populate('checkedInBy checkedOutBy', 'name employeeCode')
      .sort({ checkInAt: -1 })
      .limit(20);
    const bookingIds = [...new Set(stays.map((stay) => stay.bookingId?.toString()).filter(Boolean))];
    const [stayPayments, historyBillingMap] = await Promise.all([
      Payment.find({ $or: [{ stayId: { $in: stays.map((stay) => stay._id) } }, { bookingId: { $in: bookingIds } }] }).sort({ paidAt: -1 }),
      buildStayBillingMap(stays),
    ]);
    const staysWithPayments = stays.map((stay) => ({
      ...stay.toObject(),
      payments: stayPayments.filter((payment) => payment.stayId?.toString() === stay._id.toString() || (!payment.stayId && payment.bookingId?.toString() === stay.bookingId?.toString())),
      billing: historyBillingMap.get(stay._id.toString()) || null,
    }));

    res.json({
      success: true,
      data: { room, tasks: history, stays: staysWithPayments },
    });
  } catch (err) {
    next(err);
  }
}

async function createRoom(req, res, next) {
  try {
    const existing = await Room.findOne({ roomNumber: req.body.roomNumber });
    if (existing) {
      throw new ApiError(409, `Room ${req.body.roomNumber} already exists`);
    }

    const room = await Room.create(req.body);

    await logAudit({
      actor: req.user,
      action: 'CREATE_ROOM',
      entityType: 'Room',
      entityId: room._id,
      summary: `${req.user.name} created Room ${room.roomNumber} (Floor ${room.floor}, ${room.type}, ₹${room.ratePerNight}/night)`,
      ipAddress: req.ip,
    });

    res.status(201).json({ success: true, data: room });
  } catch (err) {
    next(err);
  }
}

async function updateRoom(req, res, next) {
  try {
    const room = await Room.findById(req.params.id);
    if (!room) {
      throw new ApiError(404, 'Room not found');
    }

    if (room.status === 'occupied' && req.body.status && req.body.status !== 'occupied') {
      throw new ApiError(400, 'Cannot change status of an occupied room directly; check out the guest first.');
    }

    Object.assign(room, req.body);
    await room.save();

    await logAudit({
      actor: req.user,
      action: 'UPDATE_ROOM',
      entityType: 'Room',
      entityId: room._id,
      summary: `${req.user.name} updated Room ${room.roomNumber}`,
      metadata: req.body,
      ipAddress: req.ip,
    });

    res.json({ success: true, data: room });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createRoomSchema,
  updateRoomSchema,
  listRooms,
  getRoomHistory,
  createRoom,
  updateRoom,
};
