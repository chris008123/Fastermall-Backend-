import { Module } from '@nestjs/common';
import { FoodController } from './food.controller';
import { FoodService } from './food.service';
import { FoodImagesController } from './food-images.controller';
import { FoodImagesService } from './food-images.service';
import { StorageService } from '../../shared/storage/storage.service';

@Module({
  controllers: [FoodController, FoodImagesController],
  providers: [FoodService, FoodImagesService, StorageService],
  exports: [FoodService],
})
export class FoodModule {}
