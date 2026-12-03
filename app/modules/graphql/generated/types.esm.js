export default {
    "scalars": [
        0,
        1,
        2,
        3,
        4,
        5,
        6,
        7,
        8,
        9,
        10,
        11,
        12,
        13,
        14,
        15,
        16,
        17,
        18,
        20,
        21,
        22,
        23,
        52,
        53,
        54,
        55
    ],
    "types": {
        "JSON": {},
        "DateTime": {},
        "BigInt": {},
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status_conditions_items_message": {},
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status_conditions_items_reason": {},
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status_conditions_items_type": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_address_city": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_address_country": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_address_line1": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_address_line2": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_address_postalCode": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_address_region": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_businessName": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_email": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_name": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_emailDomainJoining_domains_items": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_status_conditions_items_message": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_status_conditions_items_reason": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_status_conditions_items_type": {},
        "Query": {
            "listResourcemanagerMiloapisComV1alpha1OrganizationMembershipForAllNamespaces": [
                32,
                {
                    "allowWatchBookmarks": [
                        20
                    ],
                    "continue": [
                        21
                    ],
                    "fieldSelector": [
                        21
                    ],
                    "labelSelector": [
                        21
                    ],
                    "limit": [
                        22
                    ],
                    "pretty": [
                        21
                    ],
                    "resourceVersion": [
                        21
                    ],
                    "resourceVersionMatch": [
                        21
                    ],
                    "sendInitialEvents": [
                        20
                    ],
                    "shardSelector": [
                        21
                    ],
                    "timeoutSeconds": [
                        22
                    ],
                    "watch": [
                        20
                    ]
                }
            ],
            "readResourcemanagerMiloapisComV1alpha1Organization": [
                44,
                {
                    "name": [
                        21,
                        "String!"
                    ],
                    "pretty": [
                        21
                    ],
                    "resourceVersion": [
                        21
                    ]
                }
            ],
            "sessions": [
                71,
                {
                    "userID": [
                        23
                    ],
                    "activeOnly": [
                        20
                    ]
                }
            ],
            "__typename": [
                21
            ]
        },
        "Boolean": {},
        "String": {},
        "Int": {},
        "ID": {},
        "io_k8s_apimachinery_pkg_apis_meta_v1_ObjectMeta": {
            "annotations": [
                0
            ],
            "creationTimestamp": [
                1
            ],
            "deletionGracePeriodSeconds": [
                2
            ],
            "deletionTimestamp": [
                1
            ],
            "finalizers": [
                21
            ],
            "generateName": [
                21
            ],
            "generation": [
                2
            ],
            "labels": [
                0
            ],
            "managedFields": [
                25
            ],
            "name": [
                21
            ],
            "namespace": [
                21
            ],
            "ownerReferences": [
                26
            ],
            "resourceVersion": [
                21
            ],
            "selfLink": [
                21
            ],
            "uid": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "io_k8s_apimachinery_pkg_apis_meta_v1_ManagedFieldsEntry": {
            "apiVersion": [
                21
            ],
            "fieldsType": [
                21
            ],
            "fieldsV1": [
                0
            ],
            "manager": [
                21
            ],
            "operation": [
                21
            ],
            "subresource": [
                21
            ],
            "time": [
                1
            ],
            "__typename": [
                21
            ]
        },
        "io_k8s_apimachinery_pkg_apis_meta_v1_OwnerReference": {
            "apiVersion": [
                21
            ],
            "blockOwnerDeletion": [
                20
            ],
            "controller": [
                20
            ],
            "kind": [
                21
            ],
            "name": [
                21
            ],
            "uid": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "io_k8s_apimachinery_pkg_apis_meta_v1_ListMeta": {
            "continue": [
                21
            ],
            "remainingItemCount": [
                2
            ],
            "resourceVersion": [
                21
            ],
            "selfLink": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "Mutation": {
            "createResourcemanagerMiloapisComV1alpha1Organization": [
                44,
                {
                    "pretty": [
                        21
                    ],
                    "dryRun": [
                        21
                    ],
                    "fieldManager": [
                        21
                    ],
                    "fieldValidation": [
                        21
                    ],
                    "input": [
                        61
                    ]
                }
            ],
            "deleteResourcemanagerMiloapisComV1alpha1Organization": [
                29,
                {
                    "name": [
                        21,
                        "String!"
                    ],
                    "pretty": [
                        21
                    ],
                    "dryRun": [
                        21
                    ],
                    "gracePeriodSeconds": [
                        22
                    ],
                    "ignoreStoreReadErrorWithClusterBreakingPotential": [
                        20
                    ],
                    "orphanDependents": [
                        20
                    ],
                    "propagationPolicy": [
                        21
                    ],
                    "input": [
                        59
                    ]
                }
            ],
            "patchResourcemanagerMiloapisComV1alpha1Organization": [
                44,
                {
                    "name": [
                        21,
                        "String!"
                    ],
                    "pretty": [
                        21
                    ],
                    "dryRun": [
                        21
                    ],
                    "fieldManager": [
                        21
                    ],
                    "fieldValidation": [
                        21
                    ],
                    "force": [
                        20
                    ],
                    "input": [
                        0
                    ]
                }
            ],
            "deleteSession": [
                20,
                {
                    "id": [
                        21,
                        "String!"
                    ]
                }
            ],
            "__typename": [
                21
            ]
        },
        "io_k8s_apimachinery_pkg_apis_meta_v1_Status": {
            "apiVersion": [
                21
            ],
            "code": [
                22
            ],
            "details": [
                30
            ],
            "kind": [
                21
            ],
            "message": [
                21
            ],
            "metadata": [
                27
            ],
            "reason": [
                21
            ],
            "status": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "io_k8s_apimachinery_pkg_apis_meta_v1_StatusDetails": {
            "causes": [
                31
            ],
            "group": [
                21
            ],
            "kind": [
                21
            ],
            "name": [
                21
            ],
            "retryAfterSeconds": [
                22
            ],
            "uid": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "io_k8s_apimachinery_pkg_apis_meta_v1_StatusCause": {
            "field": [
                21
            ],
            "message": [
                21
            ],
            "reason": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "com_miloapis_resourcemanager_v1alpha1_OrganizationMembershipList": {
            "apiVersion": [
                21
            ],
            "items": [
                33
            ],
            "kind": [
                21
            ],
            "metadata": [
                27
            ],
            "__typename": [
                21
            ]
        },
        "com_miloapis_resourcemanager_v1alpha1_OrganizationMembership": {
            "apiVersion": [
                21
            ],
            "kind": [
                21
            ],
            "metadata": [
                24
            ],
            "spec": [
                34
            ],
            "status": [
                38
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_spec": {
            "organizationRef": [
                35
            ],
            "roles": [
                36
            ],
            "userRef": [
                37
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_spec_organizationRef": {
            "name": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_spec_roles_items": {
            "name": [
                21
            ],
            "namespace": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_spec_userRef": {
            "name": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status": {
            "appliedRoles": [
                39
            ],
            "conditions": [
                41
            ],
            "observedGeneration": [
                2
            ],
            "organization": [
                42
            ],
            "user": [
                43
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status_appliedRoles_items": {
            "appliedAt": [
                1
            ],
            "message": [
                21
            ],
            "name": [
                21
            ],
            "namespace": [
                21
            ],
            "policyBindingRef": [
                40
            ],
            "status": [
                52
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status_appliedRoles_items_policyBindingRef": {
            "name": [
                21
            ],
            "namespace": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status_conditions_items": {
            "lastTransitionTime": [
                1
            ],
            "message": [
                3
            ],
            "observedGeneration": [
                2
            ],
            "reason": [
                4
            ],
            "status": [
                53
            ],
            "type": [
                5
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status_organization": {
            "contactEmail": [
                21
            ],
            "displayName": [
                21
            ],
            "type": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status_user": {
            "avatarUrl": [
                21
            ],
            "email": [
                21
            ],
            "familyName": [
                21
            ],
            "givenName": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "com_miloapis_resourcemanager_v1alpha1_Organization": {
            "apiVersion": [
                21
            ],
            "kind": [
                21
            ],
            "metadata": [
                24
            ],
            "spec": [
                45
            ],
            "status": [
                50
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec": {
            "contactInfo": [
                46
            ],
            "emailDomainJoining": [
                48
            ],
            "type": [
                54
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo": {
            "address": [
                47
            ],
            "businessName": [
                12
            ],
            "email": [
                13
            ],
            "name": [
                14
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_address": {
            "city": [
                6
            ],
            "country": [
                7
            ],
            "line1": [
                8
            ],
            "line2": [
                9
            ],
            "postalCode": [
                10
            ],
            "region": [
                11
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_emailDomainJoining": {
            "domains": [
                15
            ],
            "roles": [
                49
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_emailDomainJoining_roles_items": {
            "name": [
                21
            ],
            "namespace": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_status": {
            "conditions": [
                51
            ],
            "observedGeneration": [
                2
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_status_conditions_items": {
            "lastTransitionTime": [
                1
            ],
            "message": [
                16
            ],
            "observedGeneration": [
                2
            ],
            "reason": [
                17
            ],
            "status": [
                55
            ],
            "type": [
                18
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status_appliedRoles_items_status": {},
        "query_listResourcemanagerMiloapisComV1alpha1NamespacedOrganizationMembership_items_items_status_conditions_items_status": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_type": {},
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_status_conditions_items_status": {},
        "io_k8s_apimachinery_pkg_apis_meta_v1_ObjectMeta_Input": {
            "annotations": [
                0
            ],
            "creationTimestamp": [
                1
            ],
            "deletionGracePeriodSeconds": [
                2
            ],
            "deletionTimestamp": [
                1
            ],
            "finalizers": [
                21
            ],
            "generateName": [
                21
            ],
            "generation": [
                2
            ],
            "labels": [
                0
            ],
            "managedFields": [
                57
            ],
            "name": [
                21
            ],
            "namespace": [
                21
            ],
            "ownerReferences": [
                58
            ],
            "resourceVersion": [
                21
            ],
            "selfLink": [
                21
            ],
            "uid": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "io_k8s_apimachinery_pkg_apis_meta_v1_ManagedFieldsEntry_Input": {
            "apiVersion": [
                21
            ],
            "fieldsType": [
                21
            ],
            "fieldsV1": [
                0
            ],
            "manager": [
                21
            ],
            "operation": [
                21
            ],
            "subresource": [
                21
            ],
            "time": [
                1
            ],
            "__typename": [
                21
            ]
        },
        "io_k8s_apimachinery_pkg_apis_meta_v1_OwnerReference_Input": {
            "apiVersion": [
                21
            ],
            "blockOwnerDeletion": [
                20
            ],
            "controller": [
                20
            ],
            "kind": [
                21
            ],
            "name": [
                21
            ],
            "uid": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "io_k8s_apimachinery_pkg_apis_meta_v1_DeleteOptions_Input": {
            "apiVersion": [
                21
            ],
            "dryRun": [
                21
            ],
            "gracePeriodSeconds": [
                2
            ],
            "ignoreStoreReadErrorWithClusterBreakingPotential": [
                20
            ],
            "kind": [
                21
            ],
            "orphanDependents": [
                20
            ],
            "preconditions": [
                60
            ],
            "propagationPolicy": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "io_k8s_apimachinery_pkg_apis_meta_v1_Preconditions_Input": {
            "resourceVersion": [
                21
            ],
            "uid": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "com_miloapis_resourcemanager_v1alpha1_Organization_Input": {
            "apiVersion": [
                21
            ],
            "kind": [
                21
            ],
            "metadata": [
                56
            ],
            "spec": [
                62
            ],
            "status": [
                67
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_Input": {
            "contactInfo": [
                63
            ],
            "emailDomainJoining": [
                65
            ],
            "type": [
                54
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_Input": {
            "address": [
                64
            ],
            "businessName": [
                12
            ],
            "email": [
                13
            ],
            "name": [
                14
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_contactInfo_address_Input": {
            "city": [
                6
            ],
            "country": [
                7
            ],
            "line1": [
                8
            ],
            "line2": [
                9
            ],
            "postalCode": [
                10
            ],
            "region": [
                11
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_emailDomainJoining_Input": {
            "domains": [
                15
            ],
            "roles": [
                66
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_spec_emailDomainJoining_roles_items_Input": {
            "name": [
                21
            ],
            "namespace": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_status_Input": {
            "conditions": [
                68
            ],
            "observedGeneration": [
                2
            ],
            "__typename": [
                21
            ]
        },
        "query_listResourcemanagerMiloapisComV1alpha1Organization_items_items_status_conditions_items_Input": {
            "lastTransitionTime": [
                1
            ],
            "message": [
                16
            ],
            "observedGeneration": [
                2
            ],
            "reason": [
                17
            ],
            "status": [
                55
            ],
            "type": [
                18
            ],
            "__typename": [
                21
            ]
        },
        "ParsedUserAgent": {
            "browser": [
                21
            ],
            "os": [
                21
            ],
            "formatted": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "GeoLocation": {
            "city": [
                21
            ],
            "country": [
                21
            ],
            "countryCode": [
                21
            ],
            "formatted": [
                21
            ],
            "__typename": [
                21
            ]
        },
        "ExtendedSession": {
            "id": [
                21
            ],
            "userUID": [
                21
            ],
            "provider": [
                21
            ],
            "ipAddress": [
                21
            ],
            "fingerprintID": [
                21
            ],
            "createdAt": [
                21
            ],
            "lastUpdatedAt": [
                21
            ],
            "userAgent": [
                69
            ],
            "location": [
                70
            ],
            "__typename": [
                21
            ]
        }
    }
}