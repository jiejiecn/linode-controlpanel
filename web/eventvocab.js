// Linode event vocabulary (pure module, no Vue) - shared by the log page and tests
// ---------- event vocabulary ----------
export const ACTIONS = {
  linode_create: '创建主机', linode_delete: '删除主机', linode_boot: '开机', linode_shutdown: '关机', linode_reboot: '重启',
  linode_resize: '调整规格', linode_resize_create: '调整规格', linode_rebuild: '重建系统', linode_migrate: '迁移', linode_migrate_datacenter: '跨机房迁移',
  linode_clone: '克隆主机', linode_update: '修改主机', linode_config_create: '创建启动配置', linode_config_update: '修改启动配置', linode_config_delete: '删除启动配置',
  linode_snapshot: '创建快照', linode_addip: '添加 IP', linode_deleteip: '删除 IP', linode_mutate: '升级主机', linode_poweroff_on: '断电重启',
  backups_enable: '启用备份', backups_cancel: '停用备份', backups_restore: '从备份恢复',
  disk_create: '创建磁盘', disk_delete: '删除磁盘', disk_resize: '调整磁盘', disk_update: '修改磁盘', disk_imagize: '磁盘制作镜像', disk_duplicate: '复制磁盘',
  password_reset: '重置 root 密码',
  volume_create: '创建卷', volume_delete: '删除卷', volume_attach: '挂载卷', volume_detach: '卸载卷', volume_resize: '扩容卷', volume_clone: '克隆卷', volume_update: '修改卷', volume_migrate: '迁移卷',
  nodebalancer_create: '创建负载均衡', nodebalancer_delete: '删除负载均衡', nodebalancer_update: '修改负载均衡',
  nodebalancer_config_create: '创建端口配置', nodebalancer_config_update: '修改端口配置', nodebalancer_config_delete: '删除端口配置',
  nodebalancer_node_create: '添加后端节点', nodebalancer_node_update: '修改后端节点', nodebalancer_node_delete: '移除后端节点',
  firewall_create: '创建防火墙', firewall_delete: '删除防火墙', firewall_update: '修改防火墙', firewall_enable: '启用防火墙', firewall_disable: '停用防火墙',
  firewall_device_add: '防火墙添加设备', firewall_device_remove: '防火墙移除设备', firewall_rules_update: '修改防火墙规则',
  ipaddress_update: '修改 IP', ipv6pool_add: '添加 IPv6 地址池', ipv6pool_delete: '删除 IPv6 地址池',
  domain_create: '创建域名', domain_delete: '删除域名', domain_update: '修改域名', domain_record_create: '添加解析记录', domain_record_update: '修改解析记录', domain_record_delete: '删除解析记录',
  image_upload: '上传镜像', image_delete: '删除镜像', image_update: '修改镜像',
  token_create: '创建 Token', token_delete: '删除 Token', token_update: '修改 Token',
  user_create: '创建用户', user_delete: '删除用户', user_update: '修改用户', user_ssh_key_add: '添加 SSH 密钥', user_ssh_key_delete: '删除 SSH 密钥', user_ssh_key_update: '修改 SSH 密钥',
  oauth_client_create: '创建 OAuth 应用', oauth_client_delete: '删除 OAuth 应用', oauth_client_update: '修改 OAuth 应用', oauth_client_secret_reset: '重置 OAuth 密钥',
  password_change: '修改登录密码', tfa_enabled: '启用两步验证', tfa_disabled: '关闭两步验证', account_update: '修改账号信息', account_settings_update: '修改账号设置',
  profile_update: '修改个人资料', payment_method_add: '添加付款方式', payment_submitted: '付款', credit_card_updated: '更新信用卡', tag_create: '创建标签', tag_delete: '删除标签',
  lke_cluster_create: '创建 K8s 集群', lke_cluster_delete: '删除 K8s 集群', lke_cluster_update: '修改 K8s 集群', lke_cluster_recycle: '回收 K8s 集群节点',
  lke_cluster_regenerate: '重新生成 K8s 集群凭据', lke_kubeconfig_regenerate: '重新生成 kubeconfig', lke_token_rotate: '轮换 K8s 服务令牌', lke_control_plane_acl_create: '创建控制平面 ACL', lke_control_plane_acl_update: '修改控制平面 ACL', lke_control_plane_acl_delete: '删除控制平面 ACL',
  lke_node_create: '新增 K8s 节点', lke_node_delete: '删除 K8s 节点', lke_node_recycle: '回收 K8s 节点', lke_pool_create: '创建节点池', lke_pool_delete: '删除节点池', lke_pool_update: '调整节点池', lke_pool_recycle: '回收节点池', lke_upgrade: '升级 K8s 版本',
  image_replicate: '复制镜像到其他地域', image_share: '共享镜像',
  vpc_create: '创建 VPC', vpc_update: '修改 VPC', vpc_delete: '删除 VPC', subnet_create: '创建子网', subnet_update: '修改子网', subnet_delete: '删除子网',
  interface_create: '创建网络接口', interface_update: '修改网络接口', interface_delete: '删除网络接口', placement_group_update: '修改置放群组', placement_group_became_non_compliant: '置放群组变为不合规', placement_group_became_compliant: '置放群组恢复合规',
  database_create: '创建数据库', database_delete: '删除数据库', stackscript_create: '创建 StackScript', stackscript_delete: '删除 StackScript',
  placement_group_create: '创建置放群组', placement_group_delete: '删除置放群组', placement_group_assign: '加入置放群组', placement_group_unassign: '移出置放群组',
  longviewclient_create: '创建 Longview 客户端', longviewclient_delete: '删除 Longview 客户端', host_reboot: '宿主机维护重启', lassie_reboot: '自动恢复重启',
  community_question_reply: '社区回复', ticket_create: '提交工单', ticket_update: '更新工单',
};
export const CATS = [
  { key: 'all', label: '全部' },
  { key: 'power', label: '电源', icon: 'power', test: a => /_(boot|shutdown|reboot|poweroff_on)$|^(host|lassie)_reboot$/.test(a) },
  { key: 'lifecycle', label: '创建 / 删除', icon: 'server', test: a => /_(create|delete|clone|rebuild|resize|resize_create|migrate|migrate_datacenter|mutate|restore)$/.test(a) && !/^(token|user|oauth|tag|payment|domain_record|nodebalancer_node|nodebalancer_config)/.test(a) },
  { key: 'storage', label: '存储', icon: 'disk', test: a => /^(volume|disk|backups|image)_/.test(a) || a === 'linode_snapshot' },
  { key: 'network', label: '网络', icon: 'lb', test: a => /^(nodebalancer|firewall|ipaddress|ipv6pool|domain|vpc|subnet|interface|placement_group)/.test(a) || /_(addip|deleteip)$/.test(a) },
  { key: 'security', label: '账号安全', icon: 'key', test: a => /^(token|user|oauth|password|tfa|account|profile|payment|credit)/.test(a) },
];
export const catOf = a => CATS.find(c => c.test && c.test(a));
export const STATUS = { finished: ['ok', '完成'], failed: ['err', '失败'], started: ['info', '进行中'], scheduled: ['off', '计划中'], notification: ['off', '通知'] };
export const ENTITY = {
  linode: '云主机', volume: '块存储', nodebalancer: '负载均衡', token: 'Token', user: '用户', disk: '磁盘', backups: '备份', domain: '域名', firewall: '防火墙',
  account: '账号', profile: '个人资料', image: '镜像', ipaddress: 'IP', lke_cluster: 'K8s 集群', lkecluster: 'K8s 集群', database: '数据库', stackscript: 'StackScript',
  placement_group: '置放群组', ticket: '工单', community: '社区', longview: 'Longview', oauth_client: 'OAuth 应用', tag: '标签',
  vpc: 'VPC', subnet: '子网', interface: '网络接口', linode_interface: '网络接口', lke_node_pool: '节点池',
};
export const TAB_OF = {
  linode: ['instances', 'instances'], volume: ['volumes', 'volumes'], nodebalancer: ['nodebalancers', 'nodebalancers'], lkecluster: ['lke', 'lke'], lke_cluster: ['lke', 'lke'],
  vpc: ['vpcs', 'vpcs'], firewall: ['firewalls', 'firewalls'], placement_group: ['placementgroups', 'placementgroups'],
};
export const actionName = a => ACTIONS[a] || a.replace(/_/g, ' ');
