import { Body, Controller, Get, Headers, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { parseIdempotencyKey } from '../../shared/utils/idempotency';
import { OrdersService } from './orders.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { RescheduleDeliveryDto } from './dto/reschedule-delivery.dto';
import { RefusedOrderDto } from './dto/refused-order.dto';
import { CustomerGuard } from '../../shared/guards/customer.guard';
import { JwtAuthGuard } from '../../shared/guards/jwt-auth.guard';
import { RolesGuard } from '../../shared/guards/roles.guard';
import { Roles } from '../../shared/decorators/roles.decorator';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import { OrderType, StaffRole } from '@prisma/client';
import { CreateDirectPreOrderDto, PreOrderPreviewQueryDto } from './dto/create-direct-preorder.dto';
import { MyOrdersQueryDto } from '../../shared/dto/my-orders-query.dto';

@UseGuards(JwtAuthGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @UseGuards(CustomerGuard)
  @Post()
  create(
    @CurrentUser() user: { userId: string },
    @Body() dto: CreateOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.ordersService.createOrder(
      user.userId,
      dto,
      parseIdempotencyKey(idempotencyKey),
    );
  }

  @UseGuards(CustomerGuard)
  @Get()
  findMine(@CurrentUser() user: { userId: string }, @Query() query: MyOrdersQueryDto) {
    return this.ordersService.findMyOrders(user.userId, {
      take: query.take,
      type: query.type ? OrderType[query.type] : undefined,
    });
  }

  // Declared before :id so "count" isn't read as an order id.
  @UseGuards(CustomerGuard)
  @Get('count')
  count(@CurrentUser() user: { userId: string }) {
    return this.ordersService.countMyOrders(user.userId);
  }

  // Marketplace checkout: the delivery windows the customer can pick from
  // (send one back as deliveryWindowStart). Declared before :id.
  @UseGuards(CustomerGuard)
  @Get('delivery-windows')
  checkoutWindows() {
    return this.ordersService.getCheckoutWindows();
  }

  // What pre-ordering a product costs now and on delivery, and when it would
  // arrive if the fee is paid now. Declared before :id.
  @UseGuards(CustomerGuard)
  @Get('preorder-preview')
  previewPreOrder(@Query() query: PreOrderPreviewQueryDto) {
    return this.ordersService.previewPreOrder(query.productId, query.quantity);
  }

  // Pre-orders a product without a quote. Pay the fee next with
  // POST /payments/initialize { orderId }: that fixes the delivery date.
  @UseGuards(CustomerGuard)
  @Post('preorder')
  createPreOrder(
    @CurrentUser() user: { userId: string },
    @Body() dto: CreateDirectPreOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.ordersService.createDirectPreOrder(user.userId, dto, parseIdempotencyKey(idempotencyKey));
  }

  // The order's delivery window and the windows it may be moved to.
  @UseGuards(CustomerGuard)
  @Get(':id/delivery-windows')
  deliveryWindows(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
  ) {
    return this.ordersService.getDeliveryWindows(id, user.userId);
  }

  // Body: { windowStart } from one of the options above.
  @UseGuards(CustomerGuard)
  @Patch(':id/delivery-window')
  rescheduleDelivery(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() dto: RescheduleDeliveryDto,
  ) {
    return this.ordersService.rescheduleDelivery(id, user.userId, dto.windowStart);
  }

  // The customer cancels their own order before it is being prepared.
  @UseGuards(CustomerGuard)
  @Post(':id/cancel')
  cancel(@CurrentUser() user: { userId: string }, @Param('id') id: string) {
    return this.ordersService.cancelByCustomer(id, user.userId);
  }

  @UseGuards(CustomerGuard)
  @Get(':id')
  findOne(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
  ) {
    return this.ordersService.findOne(id, user.userId);
  }
  
  @UseGuards(RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Patch(':id/status')
  updateStatus(@Param('id') id: string, @Body() dto: UpdateOrderStatusDto) {
    return this.ordersService.updateStatus(id, dto);
  }

  // The customer refused a marketplace order they were paying for on
  // delivery: cancelled, stock back, and the delivery fee they paid is kept.
  @UseGuards(RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Post(':id/refused')
  markRefused(
    @CurrentUser() user: { userId: string },
    @Param('id') id: string,
    @Body() dto: RefusedOrderDto,
  ) {
    return this.ordersService.markRefusedByCustomer(id, user.userId, dto.reason);
  }
}
