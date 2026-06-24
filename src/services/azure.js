import { ClientSecretCredential } from '@azure/identity';
import { ResourceManagementClient } from '@azure/arm-resources';
import { config } from '../config.js';

/**
 * Builds an authenticated credential from the configured service principal.
 * The SP needs at least the Reader role on the subscription.
 */
function credential() {
  const { tenantId, clientId, clientSecret } = config.azure;
  return new ClientSecretCredential(tenantId, clientId, clientSecret);
}

// Maps Azure ARM resource provider types to Terraform azurerm_* names so we
// can compare apples to apples against the CDKTF inventory.
const ARM_TO_TF = {
  'Microsoft.Resources/resourceGroups': 'azurerm_resource_group',
  'Microsoft.Network/virtualNetworks': 'azurerm_virtual_network',
  'Microsoft.Network/virtualNetworks/subnets': 'azurerm_subnet',
  'Microsoft.Network/networkSecurityGroups': 'azurerm_network_security_group',
  'Microsoft.Network/applicationGateways': 'azurerm_application_gateway',
  'Microsoft.Network/publicIPAddresses': 'azurerm_public_ip',
  'Microsoft.Network/loadBalancers': 'azurerm_lb',
  'Microsoft.Compute/virtualMachines': 'azurerm_linux_virtual_machine',
  'Microsoft.Compute/virtualMachineScaleSets': 'azurerm_virtual_machine_scale_set',
  'Microsoft.ContainerService/managedClusters': 'azurerm_kubernetes_cluster',
  'Microsoft.ContainerRegistry/registries': 'azurerm_container_registry',
  'Microsoft.Storage/storageAccounts': 'azurerm_storage_account',
  'Microsoft.Sql/servers': 'azurerm_sql_server',
  'Microsoft.Sql/servers/databases': 'azurerm_sql_database',
  'Microsoft.KeyVault/vaults': 'azurerm_key_vault',
  'Microsoft.Web/sites': 'azurerm_app_service',
  'Microsoft.Web/serverfarms': 'azurerm_app_service_plan',
  'Microsoft.DBforPostgreSQL/flexibleServers': 'azurerm_postgresql_flexible_server',
  'Microsoft.Cache/redis': 'azurerm_redis_cache',
};

export function armTypeToTerraform(armType) {
  return ARM_TO_TF[armType] || `azurerm_${armType.split('/').pop().toLowerCase()}`;
}

/**
 * Lists every resource deployed in the subscription, normalized to a shape
 * comparable with the CDKTF inventory: { name, type (tf), region, resourceGroup, raw }.
 */
export async function listDeployedResources() {
  if (!config.azure.configured()) {
    throw new Error('Azure service principal is not configured (set AZURE_* env vars).');
  }
  const cred = credential();
  const client = new ResourceManagementClient(cred, config.azure.subscriptionId);

  const deployed = [];

  // Resource groups are a separate API surface from resources.
  for await (const rg of client.resourceGroups.list()) {
    deployed.push({
      name: rg.name,
      type: 'azurerm_resource_group',
      region: rg.location,
      resourceGroup: rg.name,
      raw: rg,
    });
  }

  for await (const r of client.resources.list()) {
    const rgName = r.id?.split('/resourceGroups/')[1]?.split('/')[0] || null;
    deployed.push({
      name: r.name,
      type: armTypeToTerraform(r.type),
      region: r.location,
      resourceGroup: rgName,
      raw: { id: r.id, kind: r.kind, sku: r.sku, tags: r.tags },
    });
  }

  return deployed;
}
