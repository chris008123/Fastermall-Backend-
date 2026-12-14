import { Module } from '@nestjs/common';
import { AdminPreOrdersController, PreOrdersController } from './preorders.controller';
import { PreOrdersService } from './preorders.service';
import { StorageService } from '../../shared/storage/storage.service';
import { OrdersModule } from '../orders/orders.module';

@Module({
  imports: [OrdersModule],
  controllers: [PreOrdersController, AdminPreOrdersController],
  providers: [PreOrdersService, StorageService],
})
export class PreOrdersModule {}
