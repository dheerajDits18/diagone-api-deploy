import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PermissionEntity, RoleEntity, RolePermissionEntity, UserEntity } from '../../database/entities';
import { CompanyRolesController, RbacController } from './rbac.controller';
import { RbacService } from './rbac.service';

@Module({
  imports: [TypeOrmModule.forFeature([RoleEntity, PermissionEntity, RolePermissionEntity, UserEntity])],
  controllers: [RbacController, CompanyRolesController],
  providers: [RbacService],
  exports: [RbacService],
})
export class RbacModule {}
